import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';

describe('$minN query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('min-n-expression'); });
  afterEach(async () => { await fixture.client.close(); });

  it('returns smallest n values in projection and $expr', async () => {
    const projected = await fixture.collection.find({ _id: 'r1' }, {
      projection: { _id: 0, result: { $minN: { input: '$scores', n: 2 } } },
    }).toArray();
    const filtered = await fixture.collection.find({
      $expr: { $eq: [{ $minN: { input: '$scores', n: 2 } }, [61, 72]] },
    }).toArray();
    expect(projected).toEqual([{ result: [61, 72] }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it('omits nulls, preserves duplicates, and orders mixed BSON types', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $minN: { input: { $literal: [null, 2, 'x', 8, 8] }, n: 9 } },
          [2, 8, 8, 'x'],
        ],
      },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it('rejects non-array input', async () => {
    const operation = fixture.collection.find({ $expr: { $minN: { input: 5, n: 2 } } }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 5788200, message: expect.stringContaining('Input must be an array') });
  });
});
