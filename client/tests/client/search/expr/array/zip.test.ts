import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createArrayFixture,
  type ArrayFixture,
} from './priority-setup';

describe('$zip query expression', () => {
  let fixture: ArrayFixture;

  beforeEach(async () => {
    fixture = await createArrayFixture('zip-batches');
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('zips to the shortest input length by default', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $zip: { inputs: ['$left', '$right'] } },
          [[1, 'x']],
        ],
      },
    }).toArray();

    expect(found.map(doc => doc._id)).toEqual(['a']);
  });

  it('supports longest length and per-input defaults', async () => {
    const nullPadding = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $zip: {
              inputs: ['$left', '$right'],
              useLongestLength: true,
            },
          },
          [[1, 'x'], [2, null]],
        ],
      },
    }).toArray();
    const defaults = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $zip: {
              inputs: ['$left', '$right'],
              useLongestLength: true,
              defaults: [0, 'none'],
            },
          },
          [[1, 'x'], [2, 'none']],
        ],
      },
    }).toArray();

    expect(nullPadding.map(doc => doc._id)).toEqual(['a']);
    expect(defaults.map(doc => doc._id)).toEqual(['a']);
  });

  it('returns null when an input is null or missing', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $zip: { inputs: ['$left', '$right'] } },
          null,
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(found.map(doc => doc._id)).toEqual(['d', 'e']);
  });

  it.each([
    ['a non-array input', { $zip: { inputs: [[1], 2] } }, 34468, 'non-array expression'],
    [
      'defaults without longest length',
      { $zip: { inputs: ['$left', '$right'], defaults: [0, 0] } },
      34466,
      'cannot specify defaults unless useLongestLength is true',
    ],
    [
      'mismatched defaults',
      { $zip: { inputs: ['$left', '$right'], useLongestLength: true, defaults: [0] } },
      34467,
      'defaults and inputs must have the same length',
    ],
    ['empty inputs', { $zip: { inputs: [] } }, 34465, 'at least one input array'],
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
          { $zip: { inputs: ['$left', '$right'] } },
          [[1, 'x']],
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
