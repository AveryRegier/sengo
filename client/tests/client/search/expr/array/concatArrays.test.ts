import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createArrayFixture,
  type ArrayFixture,
} from './priority-setup';

describe('$concatArrays query expression', () => {
  let fixture: ArrayFixture;

  beforeEach(async () => {
    fixture = await createArrayFixture('concat-arrays-batches');
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('concatenates field arrays without flattening nested elements', async () => {
    const fields = await fixture.collection.find({
      $expr: {
        $eq: [
          { $concatArrays: ['$values', '$extras'] },
          [2, 4, 6, 8, 10],
        ],
      },
    }).toArray();
    const nested = await fixture.collection.find({
      $expr: {
        $eq: [
          { $concatArrays: [['hello', ' '], [['world'], 'again']] },
          ['hello', ' ', ['world'], 'again'],
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(fields.map(doc => doc._id)).toEqual(['a']);
    expect(nested.map(doc => doc._id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('returns null for null or missing operands', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $concatArrays: ['$values', '$extras'] },
          null,
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(found.map(doc => doc._id)).toEqual(['d', 'e']);
  });

  it('rejects non-array operands', async () => {
    const operation = fixture.collection.find({
      $expr: { $concatArrays: [[1], 2] },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 28664,
      message: expect.stringContaining('$concatArrays only supports arrays'),
    });
  });

  it('preserves indexed sort and limit performance', async () => {
    await fixture.collection.createIndex({ category: 1, rank: 1 });
    fixture.s3sim.clearLogs();

    const explain = await fixture.collection.find({
      category: 'sample',
      $expr: {
        $eq: [
          { $concatArrays: ['$values', '$extras'] },
          [2, 4, 6, 8, 10],
        ],
      },
    }, { sort: { rank: -1 }, limit: 1, explain: 'executionStats' });

    expect(explain.result?.map(doc => doc._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(fixture.s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
