import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createArithmeticFixture, type ArithmeticFixture } from '../arithmetic/setup';

describe('$asin query expression', () => {
  let fixture: ArithmeticFixture;
  beforeEach(async () => fixture = await createArithmeticFixture());
  afterEach(async () => fixture.client.close());

  it('returns NaN for NaN', async () => {
    const projected = await fixture.collection.find(
      { _id: 'batch-a' },
      { projection: { _id: 0, result: { $asin: NaN } } },
    ).toArray();
    expect(projected).toEqual([{ result: NaN }]);
  });

  it('calculates inverse sine in radians', async () => {
    const found = await fixture.collection.find({
      $expr: { $gt: [{ $asin: { $divide: ['$score', 20] } }, 0] },
    }, { sort: { _id: 1 } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['batch-a', 'batch-b', 'batch-c']);
  });

  it('returns null for null or missing operands', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $asin: '$optional' }, null] },
    }, { sort: { _id: 1 } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['batch-a', 'batch-b', 'batch-c']);
  });

  it('preserves indexed sort and limit performance', async () => {
    await fixture.collection.createIndex({ category: 1, score: 1 });
    fixture.s3sim.clearLogs();
    const explain = await fixture.collection.find({
      category: 'dinner',
      $expr: { $gt: [{ $asin: { $divide: ['$score', 20] } }, 0] },
    }, { sort: { score: -1 }, limit: 1, explain: 'executionStats' });
    expect(explain.result?.map(doc => doc._id)).toEqual(['batch-b']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(fixture.s3sim.getDocumentGets()).toHaveLength(1);
  });

  it('rejects invalid operands and arity', async () => {
    for (const [expression, code] of [
      [{ $asin: 'invalid' }, 28765],
      [{ $asin: [1, 2] }, 16020],
      [{ $asin: 2 }, 50989],
      [{ $asin: -2 }, 50989],
      [{ $asin: Infinity }, 50989],
    ] as const) {
      const operation = fixture.collection.find({ $expr: expression }).toArray();
      await expect(operation).rejects.toBeInstanceOf(MongoServerError);
      await expect(operation).rejects.toMatchObject({ code });
    }
  });
});
