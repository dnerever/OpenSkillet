import { existsSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';

if (existsSync('.env')) process.loadEnvFile('.env');

const run = Date.now().toString(36);
const PASSWORD = 'e2e-password-long-enough';
const NAME = 'Email Flow';

type Account = { email: string; handle: string };

function uniqueAddress(name: string): string {
  return `e2e-email-${name}-${run}-${Math.random().toString(36).slice(2, 6)}@example.test`;
}

async function takeMail(page: Page, to: string): Promise<string[]> {
  const response = await page.request.get(`/api/test/mail-log?to=${encodeURIComponent(to)}`);
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { entries: string[] }).entries;
}

async function loggedUrl(page: Page, to: string): Promise<URL> {
  const entries = await takeMail(page, to);
  const link = entries.join('\n').match(/https?:\/\/\S+/)?.[0];
  expect(link, `expected a logged email link for ${to}`).toBeTruthy();
  return new URL(link!);
}

async function createAccount(page: Page, name: string): Promise<Account> {
  const email = uniqueAddress(name);
  const handle = email.slice(0, email.indexOf('@'));
  const response = await page.request.post('/api/auth/sign-up/email', {
    data: { email, password: PASSWORD, name: NAME, handle },
  });
  expect(response.ok()).toBe(true);
  return { email, handle };
}

async function setVerified(email: string): Promise<void> {
  const sql = postgres(process.env['DATABASE_URL'] ?? '', { max: 1 });
  try {
    await sql`update users set email_verified = true where email = ${email}`;
  } finally {
    await sql.end();
  }
}

async function removeAccount(
  page: Page,
  account: Account,
  passwords: string[] = [],
  emails: string[] = [account.email],
): Promise<void> {
  async function expectRemoved(): Promise<void> {
    for (const email of emails) {
      for (const password of passwords) {
        const signedIn = await page.request.post('/api/auth/sign-in/email', {
          data: { email, password },
        });
        expect(signedIn.ok(), `test account ${email} still exists`).toBe(false);
      }
    }
  }

  const current = await page.request.get('/api/me');
  if (current.ok()) {
    const body = (await current.json()) as { user: { handle: string } | null };
    if (body.user?.handle === account.handle) {
      const deleted = await page.request.post('/api/auth/delete-user', {
        data: passwords[0] ? { password: passwords[0] } : {},
      });
      if (deleted.ok()) {
        await expectRemoved();
        return;
      }
    }
  }

  for (const email of emails) {
    for (const password of passwords) {
      const signedIn = await page.request.post('/api/auth/sign-in/email', {
        data: { email, password },
      });
      if (!signedIn.ok()) continue;
      const deleted = await page.request.post('/api/auth/delete-user', { data: { password } });
      expect(deleted.ok(), `could not delete test account ${email}`).toBe(true);
      await expectRemoved();
      return;
    }
  }
}

test('create an account with an emailed code and set its password', async ({ page }) => {
  const email = uniqueAddress('signup');
  const handle = email.slice(0, email.indexOf('@'));
  const account = { email, handle };

  try {
    await page.goto('/signin');
    await page.getByRole('tab', { name: 'Create account' }).click();
    await page.getByLabel('Name').fill(NAME);
    await page.getByLabel(/^Handle/).fill(handle);
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByRole('button', { name: 'Send code' }).click();

    await expect(page.getByText(new RegExp(`If ${email} can receive mail`))).toBeVisible();
    const entries = await takeMail(page, email);
    const code = entries.join('\n').match(/Verification code for .*: (\d{6})\s*$/m)?.[1];
    expect(code, 'the test mail log must contain the verification code').toBeTruthy();

    await page.getByLabel('Code').fill(code!);
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(
      page.getByText(`${email} is verified. Choose a password to finish.`),
    ).toBeVisible();
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(`/${handle}`);
    await expect(page.getByLabel(`Account menu for @${handle}`)).toBeVisible();
  } finally {
    await removeAccount(page, account, [PASSWORD]);
  }
});

test('change an unverified account email after verifying the new address', async ({ page }) => {
  const account = await createAccount(page, 'unverified');
  const newEmail = uniqueAddress('unverified-new');

  try {
    await page.goto('/settings');
    await page.getByLabel('New email').fill(newEmail);
    await page.getByRole('button', { name: 'Change email' }).click();
    await expect(
      page
        .locator('section.panel', { has: page.getByRole('heading', { name: 'Email' }) })
        .getByRole('status'),
    ).toContainText('Your email changes once you follow it');

    const verification = await loggedUrl(page, newEmail);
    expect(verification.pathname).toMatch(/verify-email$/);
    await page.goto(verification.href);

    const me = (await (await page.request.get('/api/me')).json()) as {
      user: { email: string } | null;
    };
    expect(me.user?.email).toBe(newEmail);
  } finally {
    await removeAccount(page, account, [PASSWORD], [newEmail, account.email]);
  }
});

test('a verified account approves an email change from its current address first', async ({
  page,
}) => {
  const account = await createAccount(page, 'verified');
  const newEmail = uniqueAddress('verified-new');

  try {
    await setVerified(account.email);
    await page.goto('/settings');
    await page.getByLabel('New email').fill(newEmail);
    await page.getByRole('button', { name: 'Change email' }).click();
    await expect(
      page
        .locator('section.panel', { has: page.getByRole('heading', { name: 'Email' }) })
        .getByRole('status'),
    ).toContainText('approved the change from the message');

    const approval = await loggedUrl(page, account.email);
    await page.goto(approval.href);
    let me = (await (await page.request.get('/api/me')).json()) as {
      user: { email: string } | null;
    };
    expect(me.user?.email).toBe(account.email);

    const verification = await loggedUrl(page, newEmail);
    expect(verification.pathname).toMatch(/verify-email$/);
    await page.goto(verification.href);

    me = (await (await page.request.get('/api/me')).json()) as {
      user: { email: string } | null;
    };
    expect(me.user?.email).toBe(newEmail);
  } finally {
    await removeAccount(page, account, [PASSWORD], [newEmail, account.email]);
  }
});
