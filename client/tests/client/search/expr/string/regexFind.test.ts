import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';
describe('$regexFind query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('regex-find'); });
  afterEach(async () => { await f.client.close(); });
  it('returns first match metadata and null when absent', async () => {
    const found = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $regexFind: { input: '$description', regex: 'line ([a-z]+)' } } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $regexFind: { input: '$description', regex: '^line' } }, { match: 'line', idx: 0, captures: [] }] } }).toArray();
    expect(found).toEqual([{ result: { match: 'line one', idx: 0, captures: ['one'] } }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it('reports Unicode code-point offsets and unmatched capture groups', async () => {
    const found = await f.collection.find({
      $expr: {
        $and: [
          { $eq: [
            { $regexFind: { input: 'éx line', regex: '(line)(z)?' } },
            { match: 'line', idx: 3, captures: ['line', null] },
          ] },
          { $eq: [{ $regexFind: { input: 'other', regex: 'line' } }, null] },
        ],
      },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });
});
