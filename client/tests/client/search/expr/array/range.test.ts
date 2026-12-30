import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createArrayFixture,
  type ArrayFixture,
} from './priority-setup';

describe('$range query expression', () => {
  let fixture: ArrayFixture;

  beforeEach(async () => {
    fixture = await createArrayFixture('range-batches');
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('creates ascending and descending ranges from expressions', async () => {
    const ascending = await fixture.collection.find({
      _id: 'a',
      $expr: {
        $eq: [
          { $range: ['$start', '$end', '$step'] },
          [0, 1, 2, 3, 4],
        ],
      },
    }).toArray();
    const descending = await fixture.collection.find({
      $expr: {
        $eq: [
          { $range: [10, 0, -2] },
          [10, 8, 6, 4, 2],
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(ascending.map(doc => doc._id)).toEqual(['a']);
    expect(descending).toHaveLength(5);
  });

  it('returns empty arrays for equal bounds or the wrong step direction', async () => {
    const wrongDirection = await fixture.collection.find({
      $expr: { $eq: [{ $range: [0, 10, -2] }, []] },
    }, { sort: { _id: 1 } }).toArray();
    const equal = await fixture.collection.find({
      _id: { $in: ['a', 'b', 'c'] },
      $expr: { $eq: [{ $range: ['$start', '$start'] }, []] },
    }, { sort: { _id: 1 } }).toArray();

    expect(wrongDirection).toHaveLength(5);
    expect(equal.map(doc => doc._id)).toEqual(['a', 'b', 'c']);
  });

  it.each([
    ['a fractional start', { $range: [0.5, 4] }, 34444, '32-bit integer'],
    ['a zero step', { $range: [0, 4, 0] }, 34449, 'non-zero step value'],
    ['incorrect arity', { $range: [0] }, 28667, 'takes at least 2 arguments, and at most 3'],
  ] as const)('rejects %s', async (_label, expression, code, message) => {
    const operation = fixture.collection.find({ $expr: expression } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code,
      message: expect.stringContaining(message),
    });
  });

  it('preserves indexed sort and limit performance', async () => {
    await fixture.collection.createIndex({ category: 1, rank: 1 });
    fixture.s3sim.clearLogs();

    const explain = await fixture.collection.find({
      _id: 'a',
      category: 'sample',
      $expr: { $eq: [{ $range: ['$start', '$end', '$step'] }, [0, 1, 2, 3, 4]] },
    }, { sort: { rank: -1 }, limit: 1, explain: 'executionStats' });

    expect(explain.result?.map(doc => doc._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(fixture.s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
