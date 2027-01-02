import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';
describe('$toUUID query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('to-uuid'); });
  afterEach(async () => { await f.client.close(); });
  it('converts UUID strings to BinData subtype 4', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $type: { $toUUID: '$uuidText' } } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $subtype: { $toUUID: '$uuidText' } }, 4] } }).toArray();
    expect(projected).toEqual([{ result: 'binData' }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
