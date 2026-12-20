import { expect, test } from '@playwright/test';
import { checkAccessibility } from './accessibility.ts';

const run = Date.now().toString(36);
const PASSWORD = 'e2e-password-long-enough';

test('the public landing page and sign-in form meet WCAG checks', async ({ page }) => {
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'Every recipe, with its history.' }),
  ).toBeVisible();
  await checkAccessibility(page, 'Public landing page');
  await page
    .getByRole('group', { name: 'Colour theme' })
    .getByRole('button', { name: 'Dark' })
    .click();
  await checkAccessibility(page, 'Public landing page in dark theme');

  await page.goto('/signin');
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
  await checkAccessibility(page, 'Sign-in page');

  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  let emailFocused = false;
  for (let i = 0; i < 20 && !emailFocused; i++) {
    await page.keyboard.press('Tab');
    emailFocused = await page
      .getByLabel('Email', { exact: true })
      .evaluate((element) => element === document.activeElement);
  }
  expect(emailFocused, 'keyboard tab order should reach the email field').toBe(true);
  const emailFocus = await page.getByLabel('Email', { exact: true }).evaluate((element) => {
    const style = getComputedStyle(element);
    return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth };
  });
  expect(emailFocus).toEqual({ outlineStyle: 'solid', outlineWidth: '2px' });

  await page.getByLabel('Email', { exact: true }).fill(`missing-${run}@example.test`);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await checkAccessibility(page, 'Sign-in form error');

  await page.getByRole('tab', { name: 'Create account' }).click();
  await expect(page.getByLabel('Name', { exact: true })).toBeVisible();
  await checkAccessibility(page, 'Sign-up page');

  await page.goto('/search?q=accessibility');
  await expect(page.getByRole('heading', { name: 'Search' })).toBeVisible();
  await checkAccessibility(page, 'Search page');
});

test('the recipe editor, recipe page, and cook mode meet WCAG checks', async ({ page }) => {
  test.setTimeout(60_000);
  const handle = `e2e-a11y-${run}-${Math.random().toString(36).slice(2, 6)}`;
  const email = `${handle}@example.test`;
  const created = await page.request.post('/api/auth/sign-up/email', {
    data: { email, password: PASSWORD, name: 'Accessibility tester', handle },
  });
  expect(created.ok()).toBe(true);

  try {
    await page.context().clearCookies();
    await page.goto('/signin');
    await page.getByRole('tab', { name: 'Sign in' }).click();
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.locator('form button[type="submit"]').click();
    await expect(page).toHaveURL(`/${handle}`);

    await page.goto('/new');
    await expect(page.getByRole('heading', { name: 'New recipe' })).toBeVisible();
    await checkAccessibility(page, 'New recipe editor');

    await page.getByLabel('Title', { exact: true }).fill('Accessibility loaf');
    await page.getByLabel('Amount', { exact: true }).fill('500');
    await page.getByLabel('Unit', { exact: true }).fill('g');
    await page.getByLabel('Ingredient', { exact: true }).fill('bread flour');
    await page.getByLabel('Step 1', { exact: true }).fill('Mix the dough, then bake until golden.');
    await page.getByRole('button', { name: 'Publish recipe' }).click();
    await expect(page.getByRole('heading', { name: 'Accessibility loaf' })).toBeVisible();
    await checkAccessibility(page, 'Recipe page');
    await page
      .getByRole('group', { name: 'Colour theme' })
      .getByRole('button', { name: 'Light' })
      .click();
    await checkAccessibility(page, 'Recipe page in light theme');
    await page
      .getByRole('group', { name: 'Colour theme' })
      .getByRole('button', { name: 'Dark' })
      .click();
    await checkAccessibility(page, 'Recipe page in dark theme');
    const recipePath = new URL(page.url()).pathname;

    await page.locator('details.picker > summary').click();
    await page.getByLabel('Name a new list').fill('Accessibility collection');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByText('In 1 list', { exact: true })).toBeVisible();

    await page.goto(`${recipePath}/proposals`);
    await expect(page.getByRole('heading', { name: 'Proposals' })).toBeVisible();
    await checkAccessibility(page, 'Recipe proposals page');

    await page.goto(`/${handle}/lists`);
    await expect(page.getByRole('heading', { name: 'Accessibility tester' })).toBeVisible();
    await checkAccessibility(page, 'Recipe lists page');
    await page.getByRole('link', { name: 'Accessibility collection' }).click();
    await expect(page.getByRole('heading', { name: 'Accessibility collection' })).toBeVisible();
    await checkAccessibility(page, 'Saved recipe list page');

    await page.goto('/grocery');
    await expect(page.getByRole('heading', { name: 'Grocery list' })).toBeVisible();
    await checkAccessibility(page, 'Grocery list page');

    await page.goto(`${recipePath}/edit`);
    await page
      .getByLabel('Step 1', { exact: true })
      .fill('Mix dough, then bake until deeply golden.');
    await page.getByLabel('What changed?').fill('Update the doneness cue');
    await page.getByRole('button', { name: 'Save version' }).click();
    await expect(page).toHaveURL(recipePath);

    await page.goto(`${recipePath}/history`);
    await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
    await checkAccessibility(page, 'Recipe version history and diff');
    await expect(page.locator('.semantic del')).toBeVisible();
    await expect(page.locator('.semantic ins')).toBeVisible();

    await page.goto(recipePath);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect
      .poll(() =>
        page.locator('.topbar').evaluate((element) => getComputedStyle(element).transitionDuration),
      )
      .toBe('0s');
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    await page.setViewportSize({ width: 195, height: 422 });
    const horizontalOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
      overflowing: [...document.querySelectorAll<HTMLElement>('body *')]
        .filter((element) => element.scrollWidth > element.clientWidth + 1)
        .map((element) => ({
          element: `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).replaceAll(' ', '.')}` : ''}`,
          overflow: element.scrollWidth - element.clientWidth,
        }))
        .slice(0, 5),
    }));
    expect(
      horizontalOverflow.scrollWidth <= horizontalOverflow.viewportWidth,
      `recipe page should reflow without horizontal overflow at 200% zoom: ${JSON.stringify(horizontalOverflow.overflowing)}`,
    ).toBe(true);

    await page.getByRole('link', { name: 'Cook', exact: true }).first().click();
    await expect(page.getByRole('heading', { name: 'Accessibility loaf' })).toBeVisible();
    await expect(page.getByText('Step 1 of 1')).toBeVisible();
    await checkAccessibility(page, 'Mobile cook mode');
  } finally {
    const signedIn = await page.request.post('/api/auth/delete-user', {
      data: { password: PASSWORD },
    });
    if (!signedIn.ok()) {
      const login = await page.request.post('/api/auth/sign-in/email', {
        data: { email, password: PASSWORD },
      });
      if (login.ok()) {
        await page.request.post('/api/auth/delete-user', { data: { password: PASSWORD } });
      }
    }
  }
});
