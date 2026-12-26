import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { auth } from '../auth.ts';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';
import { currentUser, requireUser, withViewer, type AppEnv } from '../middleware/session.ts';
import { generateLoginId, hashLoginId, normalizeLoginId } from '../services/login-id.ts';
import { limits } from '../services/rate-limit.ts';
import { headersWithoutStaleSession } from '../middleware/stale-session.ts';
import { readBody } from './validate.ts';

const SignInBody = z.object({
  loginId: z.string().min(1).max(64),
  password: z.string().min(1).max(128),
});

export const loginIdRoutes = new Hono<AppEnv>()
  .use('*', withViewer)
  .post('/sign-up/anonymous', limits.anonymousSignup, async (c) => {
    const requestHeaders = await headersWithoutStaleSession(c.req.raw);
    requestHeaders.delete('content-length');
    const response = await auth.handler(
      new Request(new URL('/api/auth/sign-in/anonymous', c.req.url), {
        method: 'POST',
        headers: requestHeaders,
      }),
    );
    if (!response.ok) return response;

    const body = (await response.json()) as { user?: { id?: string } };
    if (!body.user?.id) throw new Error('anonymous auth response did not include a user id');

    let loginId = generateLoginId();
    let loginIdHash = hashLoginId(loginId);
    for (let attempt = 0; attempt < 5; attempt++) {
      const [existing] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.username, loginIdHash))
        .limit(1);
      if (!existing) break;
      if (attempt === 4) throw new Error('could not generate a unique login ID');
      loginId = generateLoginId();
      loginIdHash = hashLoginId(loginId);
    }

    const [updated] = await db
      .update(users)
      .set({ email: null, username: loginIdHash, loginIdSaved: false })
      .where(eq(users.id, body.user.id))
      .returning({ id: users.id });
    if (!updated) throw new Error('anonymous auth user was not persisted');

    const headers = new Headers(response.headers);
    headers.delete('content-length');
    headers.set('content-type', 'application/json; charset=utf-8');
    return new Response(JSON.stringify({ loginId }), { status: response.status, headers });
  })
  .post('/sign-in/login-id', limits.loginIdSignIn, async (c) => {
    const { loginId, password } = await readBody(c, SignInBody);
    const normalized = normalizeLoginId(loginId);
    if (!normalized) {
      return c.json(
        { error: 'invalid_credentials', message: 'Login ID or password is incorrect.' },
        401,
      );
    }

    const requestHeaders = await headersWithoutStaleSession(c.req.raw);
    requestHeaders.delete('content-length');
    const response = await auth.handler(
      new Request(new URL('/api/auth/sign-in/username', c.req.url), {
        method: 'POST',
        headers: requestHeaders,
        body: JSON.stringify({ username: hashLoginId(normalized), password }),
      }),
    );
    if (response.status === 401) {
      return c.json(
        { error: 'invalid_credentials', message: 'Login ID or password is incorrect.' },
        401,
      );
    }
    if (!response.ok) return response;

    const headers = new Headers(response.headers);
    headers.delete('content-length');
    headers.set('content-type', 'application/json; charset=utf-8');
    return new Response(JSON.stringify({ ok: true }), { status: response.status, headers });
  })
  .post('/login-id/saved', requireUser, async (c) => {
    const user = currentUser(c);
    if (!user.isAnonymous || !user.username) {
      return c.json({ error: 'not_an_anonymous_login_id_account' }, 400);
    }
    await db.update(users).set({ loginIdSaved: true }).where(eq(users.id, user.id));
    return c.json({ ok: true });
  })
  .post('/set-password', async (c) => {
    const user = c.get('user');
    if (user?.isAnonymous && user.username) {
      const [loginIdState] = await db
        .select({ loginIdSaved: users.loginIdSaved })
        .from(users)
        .where(eq(users.id, user.id))
        .limit(1);
      if (!loginIdState?.loginIdSaved) {
        return c.json({ error: 'save_login_id_first' }, 403);
      }
    }
    return auth.handler(c.req.raw);
  });
