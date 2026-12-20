import { Resend } from 'resend';
import { env, mailer } from '../env.ts';
import { captureException } from './sentry.ts';

export const mailConfigured = mailer !== null;

const client = mailer ? new Resend(mailer.apiKey) : null;
const testMailLog: { to: string; line: string }[] = [];

/** Returns and removes the fallback messages sent to an address in test mode. */
export function takeTestMailLogs(to: string): string[] {
  const matches: string[] = [];
  for (let i = testMailLog.length - 1; i >= 0; i--) {
    if (testMailLog[i]?.to === to) matches.push(testMailLog.splice(i, 1)[0]!.line);
  }
  return matches.reverse();
}

export type MailSenderMode = 'unconfigured' | 'sandbox' | 'custom';

export function getMailSenderMode(from: string | null): MailSenderMode {
  if (!from) return 'unconfigured';
  const address = from.match(/<([^>]+)>/)?.[1] ?? from;
  const domain = address.slice(address.lastIndexOf('@') + 1).toLowerCase();
  return domain === 'resend.dev' ? 'sandbox' : 'custom';
}

export const mailSenderMode = getMailSenderMode(mailer?.from ?? null);

type MailClient = {
  emails: {
    send(message: {
      from: string;
      to: string;
      subject: string;
      html: string;
    }): Promise<{ error: { message: string } | null }>;
  };
};

/** Creates delivery around an injectable provider client for isolated tests. */
export function createMailDelivery(
  mailClient: MailClient | null,
  transport: { from: string } | null,
  capture: (err: unknown) => void = captureException,
) {
  return async function deliver(
    message: { to: string; subject: string; html: string },
    fallback: string,
  ): Promise<void> {
    if (!mailClient || !transport) {
      const line = `[mailer] No RESEND_API_KEY set. ${fallback}`;
      if (env.NODE_ENV === 'test') testMailLog.push({ to: message.to, line });
      console.log(line);
      return;
    }

    try {
      const { error } = await mailClient.emails.send({ from: transport.from, ...message });
      if (error) throw new Error(`Resend failed to send "${message.subject}": ${error.message}`);
    } catch (err) {
      console.error('[mailer] send failed', err);
      capture(err);
      throw err;
    }
  };
}

/**
 * Delivers one message, or — with no transport configured — logs `fallback`
 * instead. That keeps a fresh clone able to exercise every mail flow locally
 * without a Resend account, the same way object storage degrades to a 503
 * rather than a boot failure.
 *
 * A failed send is reported to Sentry and the log before it is rethrown:
 * `better-auth` awaits these itself and only logs a failure, so without this a
 * bad key or an unverified sender domain would be invisible. The error is
 * still thrown rather than surfaced to the requester, because the endpoints
 * that send must answer identically whether or not the address has an account.
 */
const deliver = createMailDelivery(client, mailer);

export function sendPasswordResetEmail(to: string, url: string): Promise<void> {
  return deliver(
    {
      to,
      subject: 'Reset your OpenSkillet password',
      html: `
      <p>Someone asked to reset the password for this OpenSkillet account.</p>
      <p><a href="${url}">Choose a new password</a></p>
      <p>If this wasn't you, you can ignore this email.</p>
    `,
    },
    `Reset link for ${to}:\n${url}`,
  );
}

/**
 * First step of an email change for a verified account: sent to the address
 * being replaced, so that a stolen session alone cannot move the account.
 */
export function sendChangeEmailConfirmationEmail(
  to: string,
  newEmail: string,
  url: string,
): Promise<void> {
  return deliver(
    {
      to,
      subject: 'Confirm changing your OpenSkillet email',
      html: `
      <p>Someone asked to change the email on this OpenSkillet account to <b>${escapeHtml(newEmail)}</b>.</p>
      <p><a href="${url}">Approve the change</a></p>
      <p>If this wasn't you, ignore this email and change your password.</p>
    `,
    },
    `Change-email confirmation for ${to} (to ${newEmail}):\n${url}`,
  );
}

/** Sent to the new address; following the link is what makes it the account's email. */
export function sendEmailVerificationLinkEmail(to: string, url: string): Promise<void> {
  return deliver(
    {
      to,
      subject: 'Verify your email for OpenSkillet',
      html: `
      <p>Confirm that this address belongs to you to finish updating your OpenSkillet account.</p>
      <p><a href="${url}">Verify this email</a></p>
      <p>If you didn't ask for this, you can ignore this email.</p>
    `,
    },
    `Email verification link for ${to}:\n${url}`,
  );
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** `code` is digits only, so it needs no HTML escaping. */
export function sendVerificationCodeEmail(to: string, code: string): Promise<void> {
  return deliver(
    {
      to,
      subject: `${code} is your OpenSkillet verification code`,
      html: `
      <p>Your OpenSkillet verification code is:</p>
      <p style="font-size:24px;font-weight:bold;letter-spacing:4px">${code}</p>
      <p>It expires in 10 minutes. If you didn't ask for it, you can ignore this email.</p>
    `,
    },
    `Verification code for ${to}: ${code}`,
  );
}
