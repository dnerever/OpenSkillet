import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { generateLoginId, hashLoginId, normalizeLoginId } from './login-id.ts';

describe('anonymous login IDs', () => {
  it('generates unique, grouped IDs from the unambiguous alphabet', () => {
    const ids = Array.from({ length: 500 }, generateLoginId);
    assert.equal(new Set(ids).size, ids.length);
    for (const id of ids) {
      assert.match(
        id,
        /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}(?:-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}){3}$/,
      );
    }
  });

  it('normalizes formatting before computing the keyed verifier', () => {
    const id = 'ABCD-EFGH-JKLM-NPQR';
    assert.equal(normalizeLoginId(` ${id.toLowerCase()} `), id.replaceAll('-', ''));
    assert.equal(normalizeLoginId('ABCD-EFGH-IJKL-NPQR'), null);
    assert.equal(hashLoginId(id), hashLoginId(id.replaceAll('-', '').toLowerCase()));
    assert.notEqual(hashLoginId(id), id);
  });
});
