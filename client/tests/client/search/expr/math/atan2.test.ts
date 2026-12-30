import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createArithmeticFixture, type ArithmeticFixture } from '../arithmetic/setup';

describe('$atan2 query expression', () => {
  let fixture: ArithmeticFixture;
  beforeEach(async () => fixture = await createArithmeticFixture());
  afterEach(async () => fixture.client.close());

  it('calculates inverse tangent of y divided by x', async () => {
    const found = await fixture.collection.find({
      $expr: { $gt: [{ $atan2: ['$bonus', '$score'] }, -1] },
    }, { sort: { _id: 1 } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['batch-a', 'batch-b', 'batch-c']);
  });

  it('returns null when either operand is null or missing', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $atan2: ['$optional', '$score'] }, null] },
    }, { sort: { _id: 1 } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['batch-a', 'batch-b', 'batch-c']);
  });

  it('preserves indexed sort and limit performance', async () => {
    await fixture.collection.createIndex({ category: 1, score: 1 });
    fixture.s3sim.clearLogs();
    const explain = await fixture.collection.find({
      category: 'dinner',
      $expr: { $gt: [{ $atan2: ['$bonus', '$score'] }, -1] },
    }, { sort: { score: -1 }, limit: 1, explain: 'executionStats' });
    expect(explain.result?.map(doc => doc._id)).toEqual(['batch-b']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(fixture.s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });

  it('rejects invalid operands and arity', async () => {
    for (const [expression, code] of [
      [{ $atan2: ['invalid', 1] }, 51044],
      [{ $atan2: [1] }, 16020],
    ] as const) {
      const operation = fixture.collection.find({ $expr: expression }).toArray();
      await expect(operation).rejects.toBeInstanceOf(MongoServerError);
      await expect(operation).rejects.toMatchObject({ code });
    }
  });
});
