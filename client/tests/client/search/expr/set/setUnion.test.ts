import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createArrayFixture, type ArrayFixture } from '../array/priority-setup';

describe('$setUnion query expression', () => {
  let fixture: ArrayFixture;
  beforeEach(async () => fixture = await createArrayFixture('set-union'));
  afterEach(async () => fixture.client.close());

  it('returns unique values from all input sets', async () => {
    const expression = { $setUnion: [[1, 2, 2], [2, 3], [4]] };
    const found = await fixture.collection.find({
      $expr: {
        $and: [
          { $eq: [{ $size: expression }, 4] },
          { $in: [1, expression] },
          { $in: [2, expression] },
          { $in: [3, expression] },
          { $in: [4, expression] },
        ],
      },
    }, { sort: { _id: 1 } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('returns an empty set for no inputs', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $size: { $setUnion: [] } }, 0] },
    }).toArray();
    expect(found).toHaveLength(5);
  });

  it('preserves indexed sort and limit performance', async () => {
    await fixture.collection.createIndex({ category: 1, rank: 1 });
    fixture.s3sim.clearLogs();
    const explain = await fixture.collection.find({
      category: 'sample',
      $expr: { $eq: [{ $size: { $setUnion: [[1], [2]] } }, 2] },
    }, { sort: { rank: -1 }, limit: 1, explain: 'executionStats' });
    expect(explain.result?.map(doc => doc._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(fixture.s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });

  it('rejects non-array operands', async () => {
    const operation = fixture.collection.find({
      $expr: { $setUnion: ['invalid', []] },
    }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 17043 });
  });
});
