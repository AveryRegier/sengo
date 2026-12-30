import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createArrayFixture, type ArrayFixture } from '../array/priority-setup';

describe('$setIntersection query expression', () => {
  let fixture: ArrayFixture;
  beforeEach(async () => fixture = await createArrayFixture('set-intersection'));
  afterEach(async () => fixture.client.close());

  it('returns elements present in every input set', async () => {
    const expression = {
      $setIntersection: [[1, 2, 2, 3], [2, 3, 4], [3, 2]],
    };
    const found = await fixture.collection.find({
      $expr: {
        $and: [
          { $eq: [{ $size: expression }, 2] },
          { $in: [2, expression] },
          { $in: [3, expression] },
        ],
      },
    }, { sort: { _id: 1 } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('returns an empty set for no inputs or an empty input', async () => {
    for (const expression of [
      { $setIntersection: [] },
      { $setIntersection: [[1], []] },
    ]) {
      const found = await fixture.collection.find({
        $expr: { $eq: [{ $size: expression }, 0] },
      }).toArray();
      expect(found).toHaveLength(5);
    }
  });

  it('preserves indexed sort and limit performance', async () => {
    await fixture.collection.createIndex({ category: 1, rank: 1 });
    fixture.s3sim.clearLogs();
    const explain = await fixture.collection.find({
      category: 'sample',
      $expr: { $eq: [{ $size: { $setIntersection: [[1], [1, 2]] } }, 1] },
    }, { sort: { rank: -1 }, limit: 1, explain: 'executionStats' });
    expect(explain.result?.map(doc => doc._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(fixture.s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });

  it('rejects non-array operands', async () => {
    const operation = fixture.collection.find({
      $expr: { $setIntersection: ['invalid', []] },
    }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 17047 });
  });
});
