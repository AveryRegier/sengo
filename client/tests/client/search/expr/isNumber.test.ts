import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';
describe('$isNumber query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('is-number'); });
  afterEach(async () => { await f.client.close(); });
  it('distinguishes numeric and string values', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $isNumber: '$pieces' } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $isNumber: '$pieces' } }).toArray();
    expect(projected).toEqual([{ result: true }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });
});
