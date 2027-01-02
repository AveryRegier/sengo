import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';
describe('$toInt query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('to-int'); });
  afterEach(async () => { await f.client.close(); });
  it('converts decimal values to integers', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $toInt: '$decimal' } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $toInt: '$decimal' }, 2] } }).toArray();
    expect(projected).toEqual([{ result: 2 }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it.each([
    [false, 0], [true, 1], [2.75, 2], [-1.25, -1], ['-42', -42],
    [-2147483648, -2147483648], [2147483647, 2147483647], [null, null], ['$missing', null],
  ])('converts %j', async (input, expected) => {
    const found = await f.collection.find({ $expr: { $eq: [{ $toInt: input }, expected] } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it.each([
    ['2.5', 'Failed to parse number'], [2147483648, 'overflow'],
    [-2147483649, 'overflow'], [{ $literal: [] }, 'Unsupported conversion'],
  ])('rejects invalid input %j', async (input, message) => {
    const operation = f.collection.find({ $expr: { $toInt: input } }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 241, message: expect.stringContaining(message) });
  });
});
