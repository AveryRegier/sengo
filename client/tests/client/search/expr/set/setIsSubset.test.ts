import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createArrayFixture, type ArrayFixture } from '../array/priority-setup';

describe('$setIsSubset query expression', () => {
  let fixture: ArrayFixture;
  beforeEach(async () => fixture = await createArrayFixture('set-is-subset'));
  afterEach(async () => fixture.client.close());

  it('returns true when every first-set element is in the second set', async () => {
    const found = await fixture.collection.find({
      $expr: { $setIsSubset: [[1, 2, 2], [2, 1, 3]] },
    }, { sort: { _id: 1 } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('treats equality and an empty first set as subsets', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $and: [
          { $setIsSubset: [[2, 1], [1, 2]] },
          { $setIsSubset: [[], [1, 2]] },
        ],
      },
    }).toArray();
    expect(found).toHaveLength(5);
  });

  it('preserves indexed sort and limit performance', async () => {
    await fixture.collection.createIndex({ category: 1, rank: 1 });
    fixture.s3sim.clearLogs();
    const explain = await fixture.collection.find({
      category: 'sample',
      $expr: { $setIsSubset: [[1], [1, 2]] },
    }, { sort: { rank: -1 }, limit: 1, explain: 'executionStats' });
    expect(explain.result?.map(doc => doc._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(fixture.s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });

  it('rejects invalid operands and arity', async () => {
    for (const [expression, code] of [
      [{ $setIsSubset: ['invalid', []] }, 17046],
      [{ $setIsSubset: [[]] }, 16020],
    ] as const) {
      const operation = fixture.collection.find({ $expr: expression }).toArray();
      await expect(operation).rejects.toBeInstanceOf(MongoServerError);
      await expect(operation).rejects.toMatchObject({ code });
    }
  });
});
