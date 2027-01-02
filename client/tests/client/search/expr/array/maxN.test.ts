import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';

describe('$maxN query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('max-n-expression'); });
  afterEach(async () => { await fixture.client.close(); });

  it('returns largest n values in projection and $expr', async () => {
    const projected = await fixture.collection.find({ _id: 'r1' }, {
      projection: { _id: 0, result: { $maxN: { input: '$scores', n: 2 } } },
    }).toArray();
    const filtered = await fixture.collection.find({
      $expr: { $eq: [{ $maxN: { input: '$scores', n: 2 } }, [95, 91]] },
    }).toArray();
    expect(projected).toEqual([{ result: [95, 91] }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it('omits nulls, preserves duplicates, and orders mixed BSON types', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $maxN: { input: { $literal: [null, 2, 'x', 8, 8] }, n: 9 } },
          ['x', 8, 8, 2],
        ],
      },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it('rejects non-array input', async () => {
    const operation = fixture.collection.find({ $expr: { $maxN: { input: 5, n: 2 } } }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 5788200, message: expect.stringContaining('Input must be an array') });
  });
});
