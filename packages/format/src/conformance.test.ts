import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { safeParseRecipe } from './parse.ts';

const conformanceDir = fileURLToPath(new URL('../conformance/', import.meta.url));

describe('OpenRecipe conformance fixtures', () => {
  it('matches every valid fixture with its expected parsed output', async () => {
    const validDir = `${conformanceDir}valid`;
    const fixtures = (await readdir(validDir))
      .filter((name) => name.endsWith('.recipe.md'))
      .sort();

    assert.notEqual(fixtures.length, 0);
    for (const fixture of fixtures) {
      const source = await readFile(`${validDir}/${fixture}`, 'utf8');
      const expected = JSON.parse(
        await readFile(`${validDir}/${fixture.replace('.recipe.md', '.expected.json')}`, 'utf8'),
      ) as unknown;
      const result = safeParseRecipe(source);

      assert.equal(result.ok, true, `${fixture} should parse`);
      if (result.ok) assert.deepEqual(result.doc, expected, fixture);
    }
  });

  it('rejects every invalid fixture', async () => {
    const invalidDir = `${conformanceDir}invalid`;
    const fixtures = (await readdir(invalidDir))
      .filter((name) => name.endsWith('.recipe.md'))
      .sort();

    assert.notEqual(fixtures.length, 0);
    for (const fixture of fixtures) {
      const source = await readFile(`${invalidDir}/${fixture}`, 'utf8');
      const result = safeParseRecipe(source);
      assert.equal(result.ok, false, `${fixture} should be rejected`);
    }
  });
});
