import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createArithmeticFixture,
  type ArithmeticFixture,
} from './setup';

describe('$mod query expression', () => {
  let fixture: ArithmeticFixture;

  beforeEach(async () => {
    fixture = await createArithmeticFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('returns the remainder of numeric operands', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $mod: ['$score', '$divisor'] }, 3] },
    }).toArray();

    expect(found.map(batch => batch._id)).toEqual(['batch-b']);
  });

  it('returns null for null or missing operands', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $mod: ['$score', '$optional'] }, null] },
    }, { sort: { _id: 1 } }).toArray();

    expect(found.map(batch => batch._id)).toEqual([
      'batch-a',
      'batch-b',
      'batch-c',
    ]);
  });

  it.each([
    ['wrong arity', { $mod: ['$score'] }, 16020],
    ['zero divisor', { $mod: ['$score', 0] }, 16610],
    ['non-numeric operand', { $mod: ['$score', 'invalid'] }, 16611],
  ])('rejects %s', async (_label, expression, code) => {
    const operation = fixture.collection.find({ $expr: expression }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code });
  });
});
