import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { fetchRecipeFromUrl, ImportUrlError, type ImportNetwork } from './fetch-recipe.ts';

const FIXTURE = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'fixtures/itdoesnttastelikechicken.html'),
  'utf8',
);
const PUBLIC = { address: '93.184.216.34', family: 4 };

function fakeNetwork(
  request: ImportNetwork['request'] = async () => ({
    status: 200,
    headers: { contentType: 'text/html' },
    body: FIXTURE,
  }),
  resolve: ImportNetwork['resolve'] = async () => [PUBLIC],
): ImportNetwork {
  return { request, resolve };
}

describe('fetchRecipeFromUrl', () => {
  it('pins the request to the public address that was checked', async () => {
    let connectedAddress = '';
    const network = fakeNetwork(async (_url, address) => {
      connectedAddress = address.address;
      return { status: 200, headers: {}, body: FIXTURE };
    });

    const result = await fetchRecipeFromUrl('https://example.test/recipe', undefined, network);
    assert.equal(connectedAddress, PUBLIC.address);
    assert.match(result.content, /Baked Tofu Bites/);
  });

  it('blocks a hostname if any DNS answer is private', async () => {
    let requested = false;
    const network = fakeNetwork(
      async () => {
        requested = true;
        return { status: 200, headers: {}, body: FIXTURE };
      },
      async () => [PUBLIC, { address: '10.0.0.7', family: 4 }],
    );

    await assert.rejects(fetchRecipeFromUrl('https://mixed.example/recipe', undefined, network), {
      code: 'blocked_host',
    });
    assert.equal(requested, false);
  });

  it('blocks a redirect to loopback before making a second request', async () => {
    let requests = 0;
    const network = fakeNetwork(async () => {
      requests++;
      return {
        status: 302,
        headers: { location: 'http://127.0.0.1/admin' },
        body: '',
      };
    });

    await assert.rejects(fetchRecipeFromUrl('https://example.test/recipe', undefined, network), {
      code: 'blocked_host',
    });
    assert.equal(requests, 1);
  });

  it('resolves and checks a redirected hostname before connecting', async () => {
    let requests = 0;
    let resolutions = 0;
    const network = fakeNetwork(
      async () => {
        requests++;
        return {
          status: 302,
          headers: { location: 'https://private.example/admin' },
          body: '',
        };
      },
      async (hostname) => {
        resolutions++;
        return hostname === 'private.example' ? [{ address: '10.0.0.7', family: 4 }] : [PUBLIC];
      },
    );

    await assert.rejects(fetchRecipeFromUrl('https://example.test/recipe', undefined, network), {
      code: 'blocked_host',
    });
    assert.equal(resolutions, 2);
    assert.equal(requests, 1);
  });

  it('blocks IPv6 loopback and IPv4-mapped loopback literals', async () => {
    let requests = 0;
    const network = fakeNetwork(async () => {
      requests++;
      return { status: 200, headers: {}, body: FIXTURE };
    });

    for (const url of ['http://[::1]/recipe', 'http://[::ffff:7f00:1]/recipe']) {
      await assert.rejects(fetchRecipeFromUrl(url, undefined, network), { code: 'blocked_host' });
    }
    assert.equal(requests, 0);
  });

  it('caps the response body even when its size header is missing', async () => {
    const network = fakeNetwork(async () => ({
      status: 200,
      headers: { contentType: 'text/html' },
      body: 'x'.repeat(2 * 1024 * 1024 + 1),
    }));

    await assert.rejects(fetchRecipeFromUrl('https://example.test/recipe', undefined, network), {
      code: 'response_too_large',
    });
  });

  it('reports a timeout distinctly', async () => {
    const network = fakeNetwork(
      (_url, _address, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('request aborted')), {
            once: true,
          });
        }),
    );

    await assert.rejects(
      fetchRecipeFromUrl('https://example.test/recipe', undefined, network, 5),
      (error: unknown) =>
        error instanceof ImportUrlError && error.code === 'timed_out' && error.status === 422,
    );
  });

  it('applies the timeout while DNS is resolving', async () => {
    const network = fakeNetwork(undefined, () => new Promise(() => {}));

    await assert.rejects(fetchRecipeFromUrl('https://example.test/recipe', undefined, network, 5), {
      code: 'timed_out',
    });
  });

  it('refuses redirects to non-HTTP schemes', async () => {
    const network = fakeNetwork(async () => ({
      status: 302,
      headers: { location: 'file:///etc/passwd' },
      body: '',
    }));

    await assert.rejects(fetchRecipeFromUrl('https://example.test/recipe', undefined, network), {
      code: 'invalid_url',
    });
  });

  it('limits redirects', async () => {
    const network = fakeNetwork(async (url) => ({
      status: 302,
      headers: { location: `/next?from=${encodeURIComponent(url.pathname)}` },
      body: '',
    }));

    await assert.rejects(fetchRecipeFromUrl('https://example.test/recipe', undefined, network), {
      code: 'too_many_redirects',
    });
  });
});
