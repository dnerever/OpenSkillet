import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createMailDelivery,
  getMailSenderMode,
  mailConfigured,
  sendPasswordResetEmail,
  sendVerificationCodeEmail,
} from './mailer.ts';

describe('mailer', () => {
  it('logs the link instead of sending when RESEND_API_KEY is unset', async () => {
    // The test env has no RESEND_API_KEY (see test-guard.ts / .env.example) —
    // this is what every fresh clone runs with, and is the behavior worth
    // pinning: it must not throw, and it must not silently drop the link.
    assert.equal(mailConfigured, false);

    const logs: unknown[][] = [];
    const original = console.log;
    console.log = (...args: unknown[]) => logs.push(args);
    try {
      await sendPasswordResetEmail('someone@example.test', 'https://example.test/reset/abc');
    } finally {
      console.log = original;
    }

    assert.ok(
      logs.some((args) => {
        if (typeof args[0] !== 'string') return false;
        if (!args[0].includes('someone@example.test')) return false;

        const expected = new URL('https://example.test/reset/abc');
        const candidates = args[0].match(/https?:\/\/\S+/g) ?? [];

        return candidates.some((candidate) => {
          try {
            const parsed = new URL(candidate);
            return (
              parsed.protocol === expected.protocol &&
              parsed.host === expected.host &&
              parsed.pathname === expected.pathname
            );
          } catch {
            return false;
          }
        });
      }),
      `expected the reset link to be logged, got: ${JSON.stringify(logs)}`,
    );
  });

  it('logs the verification code instead of sending when RESEND_API_KEY is unset', async () => {
    const logs: string[] = [];
    const original = console.log;
    console.log = (...args: unknown[]) => logs.push(args.map(String).join(' '));
    try {
      await sendVerificationCodeEmail('someone@example.test', '123456');
    } finally {
      console.log = original;
    }
    assert.ok(logs.some((l) => l.includes('someone@example.test') && l.includes('123456')));
  });

  it('distinguishes an unconfigured transport and the Resend sandbox sender', () => {
    assert.equal(getMailSenderMode(null), 'unconfigured');
    assert.equal(getMailSenderMode('OpenSkillet <onboarding@resend.dev>'), 'sandbox');
    assert.equal(getMailSenderMode('OpenSkillet <mail@example.test>'), 'custom');
  });

  it('captures failed provider delivery before rethrowing', async () => {
    const captured: unknown[] = [];
    const deliver = createMailDelivery(
      {
        emails: {
          async send() {
            return { error: { message: 'sender is not verified' } };
          },
        },
      },
      { from: 'OpenSkillet <mail@example.test>' },
      (error) => captured.push(error),
    );

    const original = console.error;
    console.error = () => {};
    try {
      await assert.rejects(
        deliver(
          {
            to: 'someone@example.test',
            subject: 'Test delivery',
            html: '<p>test</p>',
          },
          'Test delivery',
        ),
        /Resend failed to send .*sender is not verified/,
      );
    } finally {
      console.error = original;
    }
    assert.equal(captured.length, 1);
    assert.match(String(captured[0]), /sender is not verified/);
  });
});
