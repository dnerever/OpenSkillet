import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

const PASSWORD = 'e2e-anonymous-password';
const RECOVERED_PASSWORD = 'e2e-recovered-password';
const run = Date.now().toString(36);

function uniqueAddress(): string {
  return `e2e-anonymous-${run}-${Math.random().toString(36).slice(2, 6)}@example.test`;
}

async function loggedUrl(page: Page, to: string): Promise<URL> {
  const response = await page.request.get(`/api/test/mail-log?to=${encodeURIComponent(to)}`);
  expect(response.ok()).toBe(true);
  const entries = ((await response.json()) as { entries: string[] }).entries;
  const link = entries.join('\n').match(/https?:\/\/\S+/)?.[0];
  expect(link, `expected a logged email link for ${to}`).toBeTruthy();
  return new URL(link!);
}

async function signOut(page: Page, handle: string): Promise<void> {
  const response = await page.request.get('/api/me');
  if (!response.ok()) return;
  const body = (await response.json()) as { user: { handle: string } | null };
  if (body.user?.handle !== handle) return;
  await page.getByLabel(`Account menu for @${handle}`).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('link', { name: 'Sign in' }).first()).toBeVisible();
}

async function removeAnonymousAccount(
  page: Page,
  account: {
    loginId: string | null;
    password: string;
    passwordSet: boolean;
    handle: string | null;
  },
): Promise<void> {
  const meResponse = await page.request.get('/api/me');
  if (meResponse.ok()) {
    const body = (await meResponse.json()) as { user: { handle: string } | null };
    if (body.user && (!account.handle || body.user.handle === account.handle)) {
      const deleted = await page.request.post('/api/auth/delete-user', {
        data: account.passwordSet ? { password: account.password } : {},
      });
      expect(deleted.ok(), 'could not delete the anonymous test account').toBe(true);
      return;
    }
  }

  if (!account.loginId || !account.passwordSet) return;
  const signedIn = await page.request.post('/api/auth/sign-in/login-id', {
    data: { loginId: account.loginId, password: account.password },
  });
  if (!signedIn.ok()) return;
  const deleted = await page.request.post('/api/auth/delete-user', {
    data: { password: account.password },
  });
  expect(deleted.ok(), 'could not delete the anonymous test account').toBe(true);
}

test('create, save, and sign in to a no-email account; add recovery email and delete it', async ({
  page,
}) => {
  const account = {
    loginId: null as string | null,
    password: PASSWORD,
    passwordSet: false,
    handle: null as string | null,
  };
  const recoveryEmail = uniqueAddress();

  try {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/signin');
    await page.getByRole('tab', { name: 'Create account' }).click();
    await page.getByRole('button', { name: 'Create an anonymous account' }).click();
    await expect(
      page.getByText(/without it and your password, this account cannot be recovered/i),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Start anonymous sign-up' }).click();

    const loginId =
      (await page.locator('output[aria-label="Login ID"]').textContent())?.trim() ?? '';
    expect(loginId).toMatch(
      /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}(?:-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}){3}$/,
    );
    account.loginId = loginId;

    const continueButton = page.getByRole('button', { name: 'Continue to password' });
    await expect(continueButton).toBeDisabled();
    await page.getByRole('button', { name: 'Copy login ID' }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(loginId);
    const downloadEvent = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download login ID' }).click();
    const download = await downloadEvent;
    expect(download.suggestedFilename()).toBe('OpenSkillet-login-id.txt');
    expect(await readFile((await download.path())!, 'utf8')).toContain(loginId);
    await page.getByLabel('I’ve saved my login ID somewhere safe').check();
    await continueButton.click();

    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Set password' }).click();
    await expect(page).not.toHaveURL(/\/signin/);
    account.passwordSet = true;

    const me = (await (await page.request.get('/api/me')).json()) as {
      user: { id: string; handle: string; email: string | null; isAdmin: boolean };
    };
    expect(me.user.email).toBeNull();
    expect(me.user.isAdmin).toBe(false);
    account.handle = me.user.handle;
    expect(JSON.stringify(me)).not.toContain(loginId);

    await signOut(page, account.handle);
    await page.goto(`/${account.handle}`);
    await expect(page.locator('body')).not.toContainText(loginId);
    await page.goto('/signin');
    await page.getByRole('tab', { name: 'Sign in' }).click();
    await page.getByRole('button', { name: 'Sign in with a login ID' }).click();
    await expect(page.getByLabel('Email', { exact: true })).toBeHidden();
    await page.getByLabel('Login ID').fill(loginId);
    await page.getByLabel('Password').fill('incorrect-anonymous-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Login ID or password is incorrect.')).toBeVisible();
    await page.getByLabel('Login ID').fill('2345-6789-ABCD-EFGH');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Login ID or password is incorrect.')).toBeVisible();

    await page.getByLabel('Login ID').fill(loginId);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(`/${account.handle}`);

    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Recovery email' })).toBeVisible();
    await page.getByLabel('Recovery email').fill(recoveryEmail);
    await page.getByRole('button', { name: 'Add recovery email' }).click();
    await expect(
      page
        .locator('section.panel', { has: page.getByRole('heading', { name: 'Recovery email' }) })
        .getByRole('status'),
    ).toContainText('Your email changes once you follow it');
    const verification = await loggedUrl(page, recoveryEmail);
    await page.goto(verification.href);

    const updated = (await (await page.request.get('/api/me')).json()) as {
      user: { email: string | null } | null;
    };
    expect(updated.user?.email).toBe(recoveryEmail);

    const resetRequested = await page.request.post('/api/auth/request-password-reset', {
      data: { email: recoveryEmail, redirectTo: '/reset-password' },
    });
    expect(resetRequested.ok()).toBe(true);
    await page.goto((await loggedUrl(page, recoveryEmail)).href);
    await page.getByLabel('New password').fill(RECOVERED_PASSWORD);
    await page.getByRole('button', { name: 'Set new password' }).click();
    await expect(page.getByRole('heading', { name: 'Password changed' })).toBeVisible();
    account.password = RECOVERED_PASSWORD;

    await signOut(page, account.handle);
    await page.goto('/signin');
    await page.getByRole('tab', { name: 'Sign in' }).click();
    await page.getByRole('button', { name: 'Sign in with a login ID' }).click();
    await page.getByLabel('Login ID').fill(loginId);
    await page.getByLabel('Password').fill(RECOVERED_PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(`/${account.handle}`);

    await page.goto('/settings');
    await page.getByLabel(/^Password leave blank/).fill(account.password);
    await page.getByRole('button', { name: 'Delete my account' }).click();
    const dialog = page.getByRole('dialog', { name: /Delete your account/ });
    await dialog.getByRole('button', { name: 'Delete my account' }).click();
    await expect(page).toHaveURL('/');
    await expect(
      page.getByRole('status').getByText('Your account has been deleted.'),
    ).toBeVisible();
    account.passwordSet = false;
  } finally {
    await removeAnonymousAccount(page, account);
  }
});
