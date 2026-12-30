import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createArrayFixture,
  type ArrayFixture,
} from './priority-setup';

describe('$sortArray query expression', () => {
  let fixture: ArrayFixture;

  beforeEach(async () => {
    fixture = await createArrayFixture('sort-array-batches');
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('sorts scalar arrays in either direction', async () => {
    const ascending = await fixture.collection.find({
      $expr: {
        $eq: [
          { $sortArray: { input: '$unsorted', sortBy: 1 } },
          [1, 3, 4],
        ],
      },
    }).toArray();
    const descending = await fixture.collection.find({
      $expr: {
        $eq: [
          { $sortArray: { input: '$unsorted', sortBy: -1 } },
          [4, 3, 1],
        ],
      },
    }).toArray();

    expect(ascending.map(doc => doc._id)).toEqual(['a']);
    expect(descending.map(doc => doc._id)).toEqual(['a']);
  });

  it('sorts documents by multiple fields and handles null inputs', async () => {
    const documents = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $sortArray: {
              input: '$teams',
              sortBy: { score: -1, name: 1 },
            },
          },
          [
            { name: 'alpha', score: 2 },
            { name: 'beta', score: 2 },
            { name: 'charlie', score: 1 },
          ],
        ],
      },
    }).toArray();
    const nullOrMissing = await fixture.collection.find({
      $expr: {
        $eq: [
          { $sortArray: { input: '$unsorted', sortBy: 1 } },
          null,
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(documents.map(doc => doc._id)).toEqual(['a']);
    expect(nullOrMissing.map(doc => doc._id)).toEqual(['d', 'e']);
  });

  it.each([
    [
      'a non-array input',
      { $sortArray: { input: 7, sortBy: 1 } },
      2942504,
      'must be an array',
    ],
    [
      'an invalid direction',
      { $sortArray: { input: [], sortBy: 2 } },
      2942506,
      'must be either 1 or -1',
    ],
    [
      'a missing input',
      { $sortArray: { sortBy: 1 } },
      2942502,
      "requires 'input' to be specified",
    ],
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
      $expr: {
        $eq: [
          { $sortArray: { input: '$unsorted', sortBy: 1 } },
          [1, 3, 4],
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
