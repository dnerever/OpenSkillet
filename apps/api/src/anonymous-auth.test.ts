import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import { after, describe, it } from 'node:test';
import { createApp } from './app.ts';
import { db } from './db/index.ts';
import { users } from './db/schema.ts';
import { setRateLimitsEnabled } from './services/rate-limit.ts';
import { cleanupRun } from './test-support.ts';
import { generateLoginId } from './services/login-id.ts';

const app = createApp();
const run = Math.random().toString(36).slice(2, 8);
const PASSWORD = 'a-long-anonymous-password';
const userIds: string[] = [];

const headers = (cookie?: string) => ({
  'Content-Type': 'application/json',
  Origin: 'http://localhost:5173',
  ...(cookie ? { Cookie: cookie } : {}),
});

const post = (path: string, body: unknown, cookie?: string, ip = '198.51.100.18') =>
  app.request(path, {
    method: 'POST',
    headers: { ...headers(cookie), 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });

const cookieOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');

async function createAnonymousAccount() {
  const response = await post('/api/auth/sign-up/anonymous', {});
  assert.equal(response.status, 200, await response.clone().text());
  const { loginId } = (await response.json()) as { loginId: string };
  const cookie = cookieOf(response);
  assert.ok(cookie);

  const me = await app.request('/api/me', { headers: headers(cookie) });
  const body = (await me.json()) as {
    user: { id: string; handle: string; email: string | null; isAdmin: boolean } | null;
  };
  assert.ok(body.user);
  userIds.push(body.user.id);
  return { loginId, cookie, user: body.user };
}

describe('anonymous login ID accounts', () => {
  after(async () => cleanupRun(`not-an-email-${run}-`, undefined, userIds));

  it('creates an email-free account, requires save acknowledgement, and signs in by ID', async () => {
    const account = await createAnonymousAccount();
    assert.match(
      account.loginId,
      /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}(?:-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}){3}$/,
    );
    assert.equal(account.user.email, null);
    assert.equal(account.user.isAdmin, false);
    assert.doesNotMatch(account.user.handle, new RegExp(account.loginId.replaceAll('-', '')));

    const [stored] = await db.select().from(users).where(eq(users.id, account.user.id));
    assert.ok(stored);
    assert.equal(stored.email, null);
    assert.equal(stored.isAnonymous, true);
    assert.equal(stored.loginIdSaved, false);
    assert.notEqual(stored.username, account.loginId);

    const earlyPassword = await post('/api/me/password', { password: PASSWORD }, account.cookie);
    assert.equal(earlyPassword.status, 403);

    const saved = await post('/api/auth/login-id/saved', {}, account.cookie);
    assert.equal(saved.status, 200, await saved.clone().text());
    const setPassword = await post('/api/me/password', { password: PASSWORD }, account.cookie);
    assert.equal(setPassword.status, 200, await setPassword.clone().text());

    const signedIn = await post('/api/auth/sign-in/login-id', {
      loginId: account.loginId,
      password: PASSWORD,
    });
    assert.equal(signedIn.status, 200, await signedIn.clone().text());
    assert.deepEqual(await signedIn.json(), { ok: true });

    const wrongPassword = await post('/api/auth/sign-in/login-id', {
      loginId: account.loginId,
      password: 'a-different-wrong-password',
    });
    const unknownId = await post('/api/auth/sign-in/login-id', {
      loginId: generateLoginId(),
      password: PASSWORD,
    });
    assert.equal(wrongPassword.status, 401);
    assert.equal(unknownId.status, 401);
    assert.deepEqual(await wrongPassword.json(), await unknownId.json());
  });

  it('signs in by ID even when the browser still sends a signed-out session cookie', async () => {
    const account = await createAnonymousAccount();
    assert.equal((await post('/api/auth/login-id/saved', {}, account.cookie)).status, 200);
    assert.equal(
      (await post('/api/me/password', { password: PASSWORD }, account.cookie)).status,
      200,
    );

    // A sign-out the server applied but the browser never heard back from:
    // the cookie still names a session that no longer exists.
    assert.equal((await post('/api/auth/sign-out', {}, account.cookie)).status, 200);

    const signedIn = await post(
      '/api/auth/sign-in/login-id',
      { loginId: account.loginId, password: PASSWORD },
      account.cookie,
    );
    assert.equal(signedIn.status, 200, await signedIn.clone().text());
    const fresh = cookieOf(signedIn);
    assert.match(fresh, /better-auth\.session_token=[^;\s]+/);

    const me = await app.request('/api/me', { headers: headers(fresh) });
    const body = (await me.json()) as { user: { id: string } | null };
    assert.equal(body.user?.id, account.user.id);
  });

  it('rate limits anonymous sign-up and login-ID guesses by client IP', async () => {
    setRateLimitsEnabled(true);
    const signUpIp = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;
    try {
      for (let i = 0; i < 5; i++) await createAnonymousAccountForIp(signUpIp);
      assert.equal(
        (await post('/api/auth/sign-up/anonymous', {}, undefined, signUpIp)).status,
        429,
      );

      const loginIp = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;
      for (let i = 0; i < 10; i++) {
        const response = await post(
          '/api/auth/sign-in/login-id',
          { loginId: generateLoginId(), password: PASSWORD },
          undefined,
          loginIp,
        );
        assert.equal(response.status, 401);
      }
      assert.equal(
        (
          await post(
            '/api/auth/sign-in/login-id',
            { loginId: generateLoginId(), password: PASSWORD },
            undefined,
            loginIp,
          )
        ).status,
        429,
      );
    } finally {
      setRateLimitsEnabled(false);
    }
  });
});

async function createAnonymousAccountForIp(ip: string): Promise<void> {
  const response = await post('/api/auth/sign-up/anonymous', {}, undefined, ip);
  assert.equal(response.status, 200, await response.clone().text());
  const cookie = cookieOf(response);
  const me = await app.request('/api/me', { headers: headers(cookie) });
  const body = (await me.json()) as { user: { id: string } | null };
  assert.ok(body.user);
  userIds.push(body.user.id);
}
