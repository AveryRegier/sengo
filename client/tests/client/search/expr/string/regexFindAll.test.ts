import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';
describe('$regexFindAll query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('regex-find-all'); });
  afterEach(async () => { await f.client.close(); });
  it('returns all match metadata and empty array when absent', async () => {
    const found = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $regexFindAll: { input: '$description', regex: 'line' } } } }).toArray();
    const absent = await f.collection.find({ _id: 'r2' }, { projection: { _id: 0, result: { $regexFindAll: { input: '$description', regex: 'line' } } } }).toArray();
    expect(found).toEqual([{ result: [{ match: 'line', idx: 0, captures: [] }, { match: 'line', idx: 9, captures: [] }] }]);
    expect(absent).toEqual([{ result: [] }]);
  });

  it('reports Unicode code-point offsets for all matches in $expr', async () => {
    const found = await f.collection.find({
      $expr: {
        $eq: [
          { $regexFindAll: { input: 'é line line', regex: 'line' } },
          [{ match: 'line', idx: 2, captures: [] }, { match: 'line', idx: 7, captures: [] }],
        ],
      },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });
});
