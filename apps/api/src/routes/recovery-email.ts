import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { and, eq, isNull, like } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { users, verifications } from '../db/schema.ts';
import { currentUser, requireUser, withViewer, type AppEnv } from '../middleware/session.ts';
import { env } from '../env.ts';
import { sendEmailVerificationLinkEmail } from '../services/mailer.ts';
import { limits } from '../services/rate-limit.ts';
import { readBody } from './validate.ts';

const RecoveryEmailBody = z.object({ email: z.email().max(320) });
const RecoveryValue = z.object({ email: z.email().max(320) });
const TOKEN_LIFETIME_MS = 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return createHmac('sha256', env.BETTER_AUTH_SECRET).update(token).digest('hex');
}

function uniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}

export const recoveryEmailRoutes = new Hono<AppEnv>()
  .use('*', withViewer)
  .post('/recovery-email/request', requireUser, limits.recoveryEmail, async (c) => {
    const { email: submittedEmail } = await readBody(c, RecoveryEmailBody);
    const email = submittedEmail.trim().toLowerCase();
    const user = currentUser(c);
    const [account] = await db
      .select({ email: users.email, isAnonymous: users.isAnonymous })
      .from(users)
      .where(eq(users.id, user.id))
      .limit(1);
    if (!account?.isAnonymous || account.email !== null) {
      return c.json({ error: 'recovery_email_unavailable' }, 400);
    }

    const identifierPrefix = `recovery-email:${user.id}:`;
    await db.delete(verifications).where(like(verifications.identifier, `${identifierPrefix}%`));
    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    if (existing) return c.json({ ok: true });

    const token = randomBytes(32).toString('base64url');
    const identifier = `${identifierPrefix}${hashToken(token)}`;
    await db.insert(verifications).values({
      id: randomUUID(),
      identifier,
      value: JSON.stringify({ email }),
      expiresAt: new Date(Date.now() + TOKEN_LIFETIME_MS),
    });

    const url = new URL('/api/auth/recovery-email/verify', env.APP_URL);
    url.searchParams.set('user', user.id);
    url.searchParams.set('token', token);
    await sendEmailVerificationLinkEmail(email, url.toString());
    return c.json({ ok: true });
  })
  .get('/recovery-email/verify', async (c) => {
    const userId = c.req.query('user');
    const token = c.req.query('token');
    if (!userId || userId.length > 128 || !token || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
      return c.redirect('/settings?recoveryEmail=invalid', 303);
    }

    const identifier = `recovery-email:${userId}:${hashToken(token)}`;
    try {
      const outcome = await db.transaction(async (tx) => {
        const [verification] = await tx
          .select()
          .from(verifications)
          .where(eq(verifications.identifier, identifier))
          .limit(1);
        if (!verification) return 'invalid';
        if (verification.expiresAt <= new Date()) {
          await tx.delete(verifications).where(eq(verifications.identifier, identifier));
          return 'invalid';
        }

        const parsed = RecoveryValue.safeParse(JSON.parse(verification.value) as unknown);
        if (!parsed.success) throw new Error('invalid recovery email verification record');

        const [updated] = await tx
          .update(users)
          .set({ email: parsed.data.email, emailVerified: true })
          .where(and(eq(users.id, userId), eq(users.isAnonymous, true), isNull(users.email)))
          .returning({ id: users.id });
        if (!updated) return 'invalid';

        await tx.delete(verifications).where(eq(verifications.identifier, identifier));
        return 'verified';
      });
      return c.redirect(
        outcome === 'verified'
          ? '/settings?recoveryEmail=verified'
          : '/settings?recoveryEmail=invalid',
        303,
      );
    } catch (error) {
      if (!uniqueViolation(error)) throw error;
      await db.delete(verifications).where(eq(verifications.identifier, identifier));
      return c.redirect('/settings?recoveryEmail=unavailable', 303);
    }
  });
