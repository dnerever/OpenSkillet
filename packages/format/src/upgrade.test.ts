import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseRecipe } from './parse.ts';
import { SCHEMA_VERSION } from './schema.ts';
import { serializeRecipe } from './serialize.ts';
import { upgradeRecipeFrontmatter } from './upgrade.ts';

describe('format upgrades', () => {
  it('exercises a synthetic v1 to v2 upgrade path', () => {
    const upgraded = upgradeRecipeFrontmatter(
      { schema: 1, title: 'Synthetic', ingredients: [] },
      2,
    );
    assert.deepEqual(upgraded, {
      ok: true,
      data: { schema: 2, title: 'Synthetic', ingredients: [] },
      fromVersion: 1,
      toVersion: 2,
    });
  });

  it('reads a synthetic v2 document through the v2 to v1 upgrade', () => {
    const source = `---
schema: 2
title: "Old format reader"
ingredients: []
---

Render me.
`;
    const doc = parseRecipe(source);
    assert.equal(doc.frontmatter.schema, SCHEMA_VERSION);
    assert.equal(doc.body, 'Render me.');
    assert.equal(
      serializeRecipe(doc).startsWith('---\nschema: 1\ntitle: Old format reader'),
      true,
    );
  });

  it('does not invent an upgrade for an unsupported version', () => {
    const upgraded = upgradeRecipeFrontmatter(
      { schema: 99, title: 'Unknown', ingredients: [] },
      1,
    );
    assert.equal(upgraded.ok, false);
  });
});
