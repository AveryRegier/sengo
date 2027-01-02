import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';
describe('$replaceOne query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('replace-one'); });
  afterEach(async () => { await f.client.close(); });
  it('replaces only the first occurrence', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $replaceOne: { input: '$description', find: 'line', replacement: 'row' } } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $replaceOne: { input: '$description', find: 'line', replacement: 'row' } }, 'row one line'] } }).toArray();
    expect(projected).toEqual([{ result: 'row one line' }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it('handles case-sensitive matching, null, and regex search', async () => {
    const found = await f.collection.find({
      $expr: {
        $and: [
          { $eq: [{ $replaceOne: { input: 'Blue blue', find: 'blue', replacement: 'red' } }, 'Blue red'] },
          { $eq: [{ $replaceOne: { input: null, find: 'blue', replacement: 'red' } }, null] },
          { $eq: [{ $replaceOne: { input: 'ab12ab34', find: /[0-9]+/, replacement: 'X' } }, 'abXab34'] },
        ],
      },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });
});
