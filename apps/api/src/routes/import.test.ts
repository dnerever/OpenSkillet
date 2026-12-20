import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';
import { createApp } from '../app.ts';
import type { ImportNetwork } from '../import/fetch-recipe.ts';
import { cleanupRun } from '../test-support.ts';

/**
 * `POST /recipes/import` returns a draft and never saves it. Network access is
 * mocked here so the route suite never makes external requests.
 */

const run = Math.random().toString(36).slice(2, 8);
const PASSWORD = 'correct-horse-battery-staple';

const FIXTURE = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../import/fixtures/itdoesnttastelikechicken.html'),
  'utf8',
);

const network: ImportNetwork = {
  resolve: async () => [{ address: '93.184.216.34', family: 4 }],
  request: async () => ({
    status: 200,
    headers: { contentType: 'text/html' },
    body: FIXTURE,
  }),
};
const app = createApp({ importNetwork: network });

type Session = { cookie: string; handle: string };

async function newUser(name: string): Promise<Session> {
  const res = await app.request('/api/auth/sign-up/email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `imp-${run}-${name}@example.test`, password: PASSWORD, name }),
  });
  assert.equal(res.status, 200, await res.clone().text());
  const cookie = res.headers.get('set-cookie') ?? '';

  const me = await app.request('/api/me', { headers: { Cookie: cookie } });
  const body = (await me.json()) as { user: { handle: string } };
  return { cookie, handle: body.user.handle };
}

function auth(session: Session | null) {
  return session ? { Cookie: session.cookie } : {};
}

function importUrl(session: Session | null, url: string) {
  return app.request('/api/recipes/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth(session) },
    body: JSON.stringify({ url }),
  });
}

describe('POST /recipes/import', () => {
  after(() => cleanupRun(`imp-${run}-`));

  it('requires a signed-in user', async () => {
    const res = await importUrl(null, 'https://example.test/some-recipe');
    assert.equal(res.status, 401);
  });

  it('returns an editable draft with the original source attribution without saving it', async () => {
    const owner = await newUser('basic');

    const res = await importUrl(owner, 'https://itdoesnttastelikechicken.com/baked-tofu-bites/');
    const body = (await res.json()) as any;
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.title, 'Baked Tofu Bites');
    assert.equal(typeof body.content, 'string');
    assert.match(body.content, /url: https:\/\/itdoesnttastelikechicken\.com\/baked-tofu-bites\//);
    assert.equal('recipe' in body, false);
  });

  it('refuses a malformed URL without ever fetching', async (t) => {
    const owner = await newUser('malformed');
    const requestSpy = t.mock.method(network, 'request', async () => {
      throw new Error('request should not have been called');
    });

    const res = await importUrl(owner, 'not a url');
    assert.equal(res.status, 400);
    assert.equal(requestSpy.mock.callCount(), 0);
  });

  it('refuses a loopback address before it ever fetches', async (t) => {
    const owner = await newUser('loopback');
    const requestSpy = t.mock.method(network, 'request', async () => {
      throw new Error('request should not have been called');
    });

    const res = await importUrl(owner, 'http://127.0.0.1:9000/some-recipe');
    const body = (await res.json()) as any;
    assert.equal(res.status, 400);
    assert.equal(body.error, 'blocked_host');
    assert.equal(requestSpy.mock.callCount(), 0);
  });

  it('refuses a private-network address before it ever fetches', async (t) => {
    const owner = await newUser('private-net');
    const requestSpy = t.mock.method(network, 'request', async () => {
      throw new Error('request should not have been called');
    });

    const res = await importUrl(owner, 'http://192.168.1.1/some-recipe');
    const body = (await res.json()) as any;
    assert.equal(res.status, 400);
    assert.equal(body.error, 'blocked_host');
    assert.equal(requestSpy.mock.callCount(), 0);
  });

  it('refuses the cloud metadata address before it ever fetches', async (t) => {
    const owner = await newUser('metadata');
    const requestSpy = t.mock.method(network, 'request', async () => {
      throw new Error('request should not have been called');
    });

    const res = await importUrl(owner, 'http://169.254.169.254/latest/meta-data/');
    const body = (await res.json()) as any;
    assert.equal(res.status, 400);
    assert.equal(body.error, 'blocked_host');
    assert.equal(requestSpy.mock.callCount(), 0);
  });

  it('refuses a page with no recipe on it', async (t) => {
    const owner = await newUser('norecipe');
    t.mock.method(network, 'request', async () => ({
      status: 200,
      headers: { contentType: 'text/html' },
      body: '<html><body>Just a blog post.</body></html>',
    }));

    const res = await importUrl(owner, 'https://example.com/not-a-recipe');
    const body = (await res.json()) as any;
    assert.equal(res.status, 422);
    assert.equal(body.error, 'no_recipe_found');
  });

  it('reports the site refusing the fetch', async (t) => {
    const owner = await newUser('refused');
    t.mock.method(network, 'request', async () => ({
      status: 403,
      headers: {},
      body: '',
    }));

    const res = await importUrl(owner, 'https://example.com/blocked-recipe');
    const body = (await res.json()) as any;
    assert.equal(res.status, 422);
    assert.equal(body.error, 'fetch_failed');
  });
});
