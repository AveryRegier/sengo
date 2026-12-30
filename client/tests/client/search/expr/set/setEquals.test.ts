import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createArrayFixture, type ArrayFixture } from '../array/priority-setup';

describe('$setEquals query expression', () => {
  let fixture: ArrayFixture;
  beforeEach(async () => fixture = await createArrayFixture('set-equals'));
  afterEach(async () => fixture.client.close());

  it('ignores duplicate elements and array order', async () => {
    const found = await fixture.collection.find({
      $expr: { $setEquals: [[1, 2, 2], [2, 1]] },
    }, { sort: { _id: 1 } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('compares multiple sets and distinguishes different elements', async () => {
    const equal = await fixture.collection.find({
      $expr: { $setEquals: [[], [], []] },
    }).toArray();
    const unequal = await fixture.collection.find({
      $expr: { $setEquals: [[1], [1, 2]] },
    }).toArray();
    expect(equal).toHaveLength(5);
    expect(unequal).toEqual([]);
  });

  it('preserves indexed sort and limit performance', async () => {
    await fixture.collection.createIndex({ category: 1, rank: 1 });
    fixture.s3sim.clearLogs();
    const explain = await fixture.collection.find({
      category: 'sample',
      $expr: { $setEquals: [[1, 2], [2, 1]] },
    }, { sort: { rank: -1 }, limit: 1, explain: 'executionStats' });
    expect(explain.result?.map(doc => doc._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(fixture.s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });

  it('rejects invalid operands and insufficient arguments', async () => {
    for (const [expression, code] of [
      [{ $setEquals: ['invalid', []] }, 5887502],
      [{ $setEquals: [[]] }, 17045],
    ] as const) {
      const operation = fixture.collection.find({ $expr: expression }).toArray();
      await expect(operation).rejects.toBeInstanceOf(MongoServerError);
      await expect(operation).rejects.toMatchObject({ code });
    }
  });
});
