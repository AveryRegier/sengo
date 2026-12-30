import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createConditionalFixture,
  type ConditionalFixture,
} from './setup';

describe('$ifNull query expression', () => {
  let fixture: ConditionalFixture;

  beforeEach(async () => {
    fixture = await createConditionalFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('uses the first non-null input and treats missing fields as null', async () => {
    const fallback = await fixture.collection.find({
      $expr: { $eq: [{ $ifNull: ['$score', 5] }, 5] },
    }, { sort: { _id: 1 } }).toArray();
    const coalesced = await fixture.collection.find({
      $expr: { $eq: [{ $ifNull: ['$missing', '$score', 6] }, 6] },
    }, { sort: { _id: 1 } }).toArray();

    expect(fallback.map(order => order._id)).toEqual(['b', 'c']);
    expect(coalesced.map(order => order._id)).toEqual(['b', 'c']);
  });

  it.each([
    ['zero', 0, 'a'],
    ['false', false, 'd'],
    ['empty string', '', 'e'],
    ['empty array', [], 'f'],
  ] as const)('preserves %s as a non-null value', async (_label, value, expectedId) => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [{ $ifNull: ['$score', 9] }, value],
      },
    }).toArray();

    expect(found.map(order => order._id)).toEqual([expectedId]);
  });

  it('does not evaluate replacement expressions after a non-null input', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $ifNull: [8, { $divide: [1, '$divisor'] }] },
          8,
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(found.map(order => order._id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });

  it.each([
    ['scalar operand', '$score'],
    ['empty array', []],
    ['one argument', ['$score']],
  ] as const)('rejects %s', async (_label, operand) => {
    const operation = fixture.collection.find({
      $expr: { $ifNull: operand },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 1257300 });
  });

  it('works as a residual expression with index, sort, and limit', async () => {
    await fixture.collection.createIndex({ lane: 1, amount: 1 });
    fixture.s3sim.clearLogs();

    const found = await fixture.collection.find({
      lane: 'north',
      $expr: {
        $eq: [{ $ifNull: ['$score', 99] }, 99],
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
