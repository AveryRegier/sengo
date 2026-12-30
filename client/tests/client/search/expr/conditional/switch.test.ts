import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createConditionalFixture,
  type ConditionalFixture,
} from './setup';

describe('$switch query expression', () => {
  let fixture: ConditionalFixture;

  beforeEach(async () => {
    fixture = await createConditionalFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('returns the first matching branch and supports a default expression', async () => {
    const first = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $switch: {
              branches: [
                { case: { $gte: ['$amount', 10] }, then: 'large' },
                { case: { $eq: ['$lane', 'north'] }, then: 'north' },
                { case: true, then: 'other' },
              ],
              default: 'fallback',
            },
          },
          'north',
        ],
      },
    }).toArray();
    const fallback = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $switch: {
              branches: [
                { case: { $gte: ['$amount', 100] }, then: 'large' },
              ],
              default: { $add: ['$amount', 1] },
            },
          },
          { $add: ['$amount', 1] },
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(first.map(order => order._id)).toEqual(['b']);
    expect(fallback.map(order => order._id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });

  it('coerces case expressions to boolean and keeps branch order', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $switch: {
              branches: [
                { case: { $gte: ['$amount', 10] }, then: 'large' },
                { case: 'truthy', then: 'first' },
                { case: true, then: 'second' },
              ],
              default: 'fallback',
            },
          },
          'first',
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(found.map(order => order._id)).toEqual(['b', 'c', 'd', 'e', 'f']);
  });

  it('evaluates only the selected branch and default', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $switch: {
              branches: [
                { case: true, then: '$amount' },
                { case: true, then: { $divide: [1, '$divisor'] } },
              ],
              default: { $divide: [1, '$divisor'] },
            },
          },
          '$amount',
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(found.map(order => order._id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });

  it.each([
    ['missing branches', { $switch: {} }, 40068],
    [
      'empty branches',
      { $switch: { branches: [], default: 1 } },
      40068,
    ],
    [
      'branch missing case',
      { $switch: { branches: [{ then: 1 }], default: 2 } },
      40064,
    ],
    [
      'branch missing then',
      { $switch: { branches: [{ case: true }], default: 2 } },
      40065,
    ],
    [
      'branch with extra field',
      { $switch: { branches: [{ case: true, then: 1, extra: 2 }], default: 2 } },
      40063,
    ],
    [
      'no matching branch or default',
      { $switch: { branches: [{ case: false, then: 1 }] } },
      40069,
    ],
  ] as const)('rejects %s', async (_label, expression, code) => {
    const operation = fixture.collection.find({ $expr: expression } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code });
  });

  it('works as a residual expression with index, sort, and limit', async () => {
    await fixture.collection.createIndex({ lane: 1, amount: 1 });
    fixture.s3sim.clearLogs();

    const found = await fixture.collection.find({
      lane: 'north',
      $expr: {
        $eq: [
          {
            $switch: {
              branches: [
                { case: { $gte: ['$amount', 10] }, then: 'large' },
                { case: { $gte: ['$amount', 5] }, then: 'medium' },
              ],
              default: 'small',
            },
          },
          'small',
        ],
      },
    }, {
      sort: { amount: 1 },
      limit: 1,
    }).toArray();

    expect(found.map(order => order._id)).toEqual(['b']);
    expect(fixture.s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
