import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createConditionalFixture,
  type ConditionalFixture,
} from './setup';

describe('$cond query expression', () => {
  let fixture: ConditionalFixture;

  beforeEach(async () => {
    fixture = await createConditionalFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('supports object syntax', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $cond: {
              if: { $gte: ['$amount', 8] },
              then: 'large',
              else: 'small',
            },
          },
          'large',
        ],
      },
    }).toArray();

    expect(found.map(order => order._id)).toEqual(['a', 'e']);
  });

  it('supports array syntax', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $cond: [{ $eq: ['$lane', 'north'] }, '$amount', -1] },
          -1,
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(found.map(order => order._id)).toEqual(['c', 'd', 'e', 'f']);
  });

  it.each([
    ['false', false],
    ['zero', 0],
    ['null', null],
    ['missing', '$missing'],
  ] as const)('treats %s conditions as false', async (_label, condition) => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [{
          $cond: {
            if: condition,
            then: '$amount',
            else: 7,
          },
        }, 7],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(found.map(order => order._id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });

  it.each([
    ['string', 'false'],
    ['array', []],
  ] as const)('treats a non-empty %s condition as true', async (_label, condition) => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [{
          $cond: {
            if: condition,
            then: '$amount',
            else: 7,
          },
        }, '$amount'],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(found.map(order => order._id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });

  it('evaluates only the selected result branch', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          {
            $cond: {
              if: true,
              then: '$amount',
              else: { $divide: [1, '$divisor'] },
            },
          },
          '$amount',
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(found.map(order => order._id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });

  it.each([
    [
      'object missing else',
      { $cond: { if: true, then: 1 } },
      17082,
    ],
    [
      'array with wrong arity',
      { $cond: [true, 1] },
      16020,
    ],
    [
      'non-object and non-array operand',
      { $cond: true },
      16020,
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
            $cond: {
              if: { $gte: ['$amount', 10] },
              then: 'large',
              else: 'small',
            },
          },
          'small',
        ],
      },
    }, {
      sort: { amount: -1 },
      limit: 1,
    }).toArray();

    expect(found.map(order => order._id)).toEqual(['b']);
    expect(fixture.s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(2);
  });
});
