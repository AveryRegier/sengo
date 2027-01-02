import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';
describe('$regexMatch query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('regex-match'); });
  afterEach(async () => { await f.client.close(); });
  it('matches anchors and options in projection and $expr', async () => {
    const found = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $regexMatch: { input: '$description', regex: '^line', options: 'i' } } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $regexMatch: { input: '$name', regex: '^cafe', options: 'i' } } }).toArray();
    expect(found).toEqual([{ result: true }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it('returns false for a non-match and supports case-insensitive options', async () => {
    const found = await f.collection.find({
      $expr: {
        $and: [
          { $eq: [{ $regexMatch: { input: 'BLUE', regex: '^blue$', options: 'i' } }, true] },
          { $eq: [{ $regexMatch: { input: 'BLUE', regex: '^blue$' } }, false] },
        ],
      },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });
});
