import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CliIO } from './commands.ts';
import { diffRecipeFiles, getRecipe, lintRecipe, runCli } from './commands.ts';

function createIO(files: Record<string, string> = {}) {
  const output = { stdout: '', stderr: '', fetchedUrl: '' };
  const io: CliIO = {
    stdout: (text) => (output.stdout += text),
    stderr: (text) => (output.stderr += text),
    fetch: async (input) => {
      output.fetchedUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      return new Response('---\nschema: 1\ntitle: Retrieved\ningredients: []\n---\n');
    },
    readFile: async (path) => {
      const name = path.split('/').at(-1) ?? '';
      const content = files[name];
      if (content === undefined) throw new Error('file not found');
      return content;
    },
  };
  return { io, output };
}

const valid = `---
schema: 1
title: Soup
ingredients: []
---

Stir.
`;

describe('openrecipe CLI', () => {
  it('gets public raw recipe markdown without authentication', async () => {
    const { io, output } = createIO();
    assert.equal(await getRecipe('@cook/soup', io), 0);
    assert.match(output.fetchedUrl, /^https:\/\/openskillet\.com\/api\/recipes\/cook\/soup\/raw$/);
    assert.match(output.stdout, /title: Retrieved/);
    assert.equal(output.stderr, '');
  });

  it('rejects malformed recipe addresses without making a request', async () => {
    const { io, output } = createIO();
    assert.equal(await getRecipe('cook/soup', io), 2);
    assert.equal(output.fetchedUrl, '');
    assert.match(output.stderr, /Expected @handle\/slug/);
  });

  it('lints valid and invalid recipe files through the format parser', async () => {
    const { io, output } = createIO({ 'soup.md': valid, 'bad.md': 'not a recipe' });
    assert.equal(await lintRecipe('soup.md', io), 0);
    assert.match(output.stdout, /Valid recipe: Soup/);
    assert.equal(await lintRecipe('bad.md', io), 1);
    assert.match(output.stderr, /bad\.md:1:1:/);
  });

  it('reports semantic changes and the no-change case', async () => {
    const updated = valid.replace('title: Soup', 'title: Better Soup').replace('Stir.', 'Simmer.');
    const { io, output } = createIO({ 'a.md': valid, 'b.md': updated, 'same.md': valid });
    assert.equal(await diffRecipeFiles('a.md', 'b.md', io), 0);
    assert.match(output.stdout, /Renamed from/);
    assert.match(output.stdout, /Method: reworded a step/);
    assert.equal(await diffRecipeFiles('a.md', 'same.md', io), 0);
    assert.match(output.stdout, /No semantic changes/);
  });

  it('prints usage for unsupported or incomplete commands', async () => {
    const { io, output } = createIO();
    assert.equal(await runCli(['push'], io), 2);
    assert.match(output.stderr, /openrecipe get/);
  });
});
