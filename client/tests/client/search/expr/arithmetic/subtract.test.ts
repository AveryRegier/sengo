import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Long } from 'bson';
import { MongoServerError } from '../../../../../src/errors';
import {
  createArithmeticFixture,
  type ArithmeticFixture,
} from './setup';

describe('$subtract query expression', () => {
  let fixture: ArithmeticFixture;

  beforeEach(async () => {
    fixture = await createArithmeticFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('subtracts the second numeric operand from the first', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $subtract: ['$score', '$bonus'] }, 10] },
    }, { sort: { _id: 1 } }).toArray();

    expect(found.map(batch => batch._id)).toEqual(['batch-a', 'batch-b']);
  });

  it('returns null for null or missing operands', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $subtract: ['$score', '$optional'] }, null] },
    }, { sort: { _id: 1 } }).toArray();

    expect(found.map(batch => batch._id)).toEqual([
      'batch-a',
      'batch-b',
      'batch-c',
    ]);
  });

  it('subtracts milliseconds from dates', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $subtract: ['$scheduledAt', 1500] },
          new Date('2025-12-31T23:59:58.500Z'),
        ],
      },
    }).toArray();

    expect(found.map(batch => batch._id)).toEqual(['batch-a']);
  });

  it('subtracts dates to return elapsed milliseconds', async () => {
    const projected = await fixture.collection.find(
      { _id: 'batch-a' },
      {
        projection: {
          _id: 0,
          elapsed: { $subtract: ['$nextAt', '$scheduledAt'] },
        },
      },
    ).toArray();

    expect(projected).toEqual([{ elapsed: Long.fromNumber(86400000) }]);
  });

  it.each([
    ['wrong arity', { $subtract: ['$score'] }, 16020],
    ['non-numeric operand', { $subtract: ['$score', 'invalid'] }, 14],
  ])('rejects %s', async (_label, expression, code) => {
    const operation = fixture.collection.find({ $expr: expression }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code });
  });
});
