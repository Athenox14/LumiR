import test from 'node:test'
import assert from 'node:assert/strict'
import { parseVariant, variantKey } from '../server/utils/streamVariant'

test('la clé de version se relit à l\'identique', () => {
  for (const v of [{}, { audio: 2 }, { subtitle: 3 }, { audio: 2, subtitle: 3 }, { audio: 0 }]) {
    assert.deepEqual(parseVariant(variantKey(v)), v)
  }
  assert.deepEqual(parseVariant(undefined), {})
})

test('une clé mal formée est refusée', () => {
  for (const k of ['', 'a', 's', 'a2s3', '-s3', 's3-a2', 'a-1', 'a2-', '../x', 'a2;rm', 'a1234', ['a1'], 2]) {
    assert.equal(parseVariant(k), null, String(k))
  }
})
