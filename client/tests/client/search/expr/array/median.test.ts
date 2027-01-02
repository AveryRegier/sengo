import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';

describe('$median query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('median-expression'); });
  afterEach(async () => { await fixture.client.close(); });

  it('returns the median for odd and even arrays', async () => {
    const odd = await fixture.collection.find({
      $expr: { $eq: [{ $median: { input: '$scores', method: 'approximate' } }, 88] },
    }).toArray();
    const even = await fixture.collection.find({
      $expr: { $eq: [{ $median: { input: '$scores', method: 'approximate' } }, 40] },
    }).toArray();
    expect(odd.map(doc => doc._id)).toEqual(['r1']);
    expect(even.map(doc => doc._id)).toEqual(['r2']);
  });

  it('ignores non-numeric array elements and returns null for empty arrays', async () => {
    const mixed = await fixture.collection.find({
      $expr: { $eq: [{ $median: { input: [2, 'x', null, 8], method: 'approximate' } }, 2] },
    }).toArray();
    const empty = await fixture.collection.find({
      $expr: { $eq: [{ $median: { input: [], method: 'approximate' } }, null] },
    }).toArray();
    expect(mixed.map(doc => doc._id)).toEqual(['r1', 'r2']);
    expect(empty.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it('requires a calculation method', async () => {
    const operation = fixture.collection.find({
      $expr: { $median: { input: '$scores' } },
    }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 40414,
      message: expect.stringContaining('required field'),
    });
  });
});
