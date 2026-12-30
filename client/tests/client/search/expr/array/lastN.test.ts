import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createArrayFixture,
  type ArrayFixture,
} from './priority-setup';

describe('$lastN query expression', () => {
  let fixture: ArrayFixture;

  beforeEach(async () => {
    fixture = await createArrayFixture('last-n-array-batches');
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('returns the last n elements in original order', async () => {
    const found = await fixture.collection.find({
      _id: 'a',
      $expr: {
        $eq: [
          { $lastN: { input: '$values', n: '$count' } },
          [4, 6],
        ],
      },
    }).toArray();

    expect(found.map(doc => doc._id)).toEqual(['a']);
  });

  it('returns the whole array for large n and an empty array for empty input', async () => {
    const large = await fixture.collection.find({
      _id: 'b',
      $expr: {
        $eq: [
          { $lastN: { input: '$values', n: '$count' } },
          [1, 3, 5],
        ],
      },
    }).toArray();
    const empty = await fixture.collection.find({
      _id: 'c',
      $expr: {
        $eq: [
          { $lastN: { input: '$values', n: 1 } },
          [],
        ],
      },
    }).toArray();

    expect(large.map(doc => doc._id)).toEqual(['b']);
    expect(empty.map(doc => doc._id)).toEqual(['c']);
  });

  it.each([
    ['a non-array input', { $lastN: { input: 7, n: 2 } }, 5788200, 'Input must be an array'],
    ['zero n', { $lastN: { input: '$values', n: 0 } }, 5787908, "'n' must be greater than 0"],
    ['fractional n', { $lastN: { input: '$values', n: 1.5 } }, 5787903, "must be of integral type"],
    ['missing n', { $lastN: { input: '$values' } }, 5787906, "Missing value for 'n'"],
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
      category: 'sample',
      $expr: { $eq: [{ $lastN: { input: '$values', n: 2 } }, [4, 6]] },
    }, { sort: { rank: -1 }, limit: 1, explain: 'executionStats' });

    expect(explain.result?.map(doc => doc._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(fixture.s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
