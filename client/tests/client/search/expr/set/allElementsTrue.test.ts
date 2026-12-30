import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createArrayFixture, type ArrayFixture } from '../array/priority-setup';

describe('$allElementsTrue query expression', () => {
  let fixture: ArrayFixture;
  beforeEach(async () => fixture = await createArrayFixture('all-elements-true'));
  afterEach(async () => fixture.client.close());

  it('returns true when every top-level value is truthy', async () => {
    const found = await fixture.collection.find({
      $expr: { $allElementsTrue: [[true, 1, 'ready', [false]]] },
    }, { sort: { _id: 1 } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('treats false, zero, and null as false while accepting an empty array', async () => {
    const empty = await fixture.collection.find({
      $expr: { $allElementsTrue: [[]] },
    }, { sort: { _id: 1 } }).toArray();
    const falsy = await fixture.collection.find({
      $expr: { $allElementsTrue: [[0, false, null]] },
    }).toArray();
    expect(empty.map(doc => doc._id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(falsy).toEqual([]);
  });

  it('preserves indexed sort and limit performance', async () => {
    await fixture.collection.createIndex({ category: 1, rank: 1 });
    fixture.s3sim.clearLogs();
    const explain = await fixture.collection.find({
      category: 'sample',
      $expr: { $allElementsTrue: [[true, 1]] },
    }, { sort: { rank: -1 }, limit: 1, explain: 'executionStats' });
    expect(explain.result?.map(doc => doc._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(fixture.s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });

  it('rejects invalid operands and arity', async () => {
    for (const [expression, code] of [
      [{ $allElementsTrue: 'invalid' }, 17040],
      [{ $allElementsTrue: [] }, 16020],
    ] as const) {
      const operation = fixture.collection.find({ $expr: expression }).toArray();
      await expect(operation).rejects.toBeInstanceOf(MongoServerError);
      await expect(operation).rejects.toMatchObject({ code });
    }
  });
});
