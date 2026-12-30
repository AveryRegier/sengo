import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createArrayFixture,
  type ArrayFixture,
} from './priority-setup';

describe('$last query expression', () => {
  let fixture: ArrayFixture;

  beforeEach(async () => {
    fixture = await createArrayFixture('last-array-batches');
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('returns the last array element', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $last: '$values' }, 6] },
    }).toArray();

    expect(found.map(doc => doc._id)).toEqual(['a']);
  });

  it('treats empty, null, and missing values as empty through $ifNull', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $ifNull: [{ $last: '$values' }, 'empty'] },
          'empty',
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(found.map(doc => doc._id)).toEqual(['c', 'd', 'e']);
  });

  it('rejects a non-array operand', async () => {
    const operation = fixture.collection.find({
      $expr: { $last: 7 },
    }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 28689,
      message: expect.stringContaining("$last's argument must be an array"),
    });
  });

  it('preserves indexed sort and limit performance', async () => {
    await fixture.collection.createIndex({ category: 1, rank: 1 });
    fixture.s3sim.clearLogs();

    const explain = await fixture.collection.find({
      category: 'sample',
      $expr: { $eq: [{ $last: '$values' }, 6] },
    }, { sort: { rank: -1 }, limit: 1, explain: 'executionStats' });

    expect(explain.result?.map(doc => doc._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(fixture.s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
