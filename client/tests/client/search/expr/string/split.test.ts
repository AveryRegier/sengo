import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';
describe('$split query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('split-expression'); });
  afterEach(async () => { await f.client.close(); });
  it('splits strings in projection and $expr', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $split: ['$description', ' '] } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $split: ['$description', ' '] }, ['line', 'one', 'line']] } }).toArray();
    expect(projected).toEqual([{ result: ['line', 'one', 'line'] }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it('handles unmatched delimiters, boundary delimiters, and regex captures', async () => {
    const found = await f.collection.find({
      $expr: {
        $and: [
          { $eq: [{ $split: ['blue', '/'] }, ['blue']] },
          { $eq: [{ $split: ['-blue-', '-'] }, ['', 'blue', '']] },
          { $eq: [{ $split: ['a--b-c', /(-+)/] }, ['a', '--', 'b', '-', 'c']] },
        ],
      },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });
});
