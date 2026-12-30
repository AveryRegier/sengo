import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createArithmeticFixture,
  type ArithmeticFixture,
} from './setup';

describe('$abs query expression', () => {
  let fixture: ArithmeticFixture;

  beforeEach(async () => {
    fixture = await createArithmeticFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('returns the absolute value of a numeric expression', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $gte: [
          { $abs: { $subtract: ['$score', { $add: ['$bonus', 1] }] } },
          9,
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(found.map(batch => batch._id)).toEqual(['batch-a', 'batch-b']);
  });

  it('supports an array-wrapped operand', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $abs: ['$score'] }, 15] },
    }).toArray();

    expect(found.map(batch => batch._id)).toEqual(['batch-b']);
  });

  it('returns null for null or missing operands', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $abs: '$optional' }, null] },
    }, { sort: { _id: 1 } }).toArray();

    expect(found.map(batch => batch._id)).toEqual([
      'batch-a',
      'batch-b',
      'batch-c',
    ]);
  });

  it('rejects non-numeric string operands', async () => {
    const operation = fixture.collection.find({
      $expr: { $abs: 'score' },
    }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 28765 });
  });
});
