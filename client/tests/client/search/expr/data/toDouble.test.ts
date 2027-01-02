import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';
describe('$toDouble query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('to-double'); });
  afterEach(async () => { await f.client.close(); });
  it('converts numeric values to doubles', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $toDouble: '$pieces' } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $toDouble: '$pieces' }, 12] } }).toArray();
    expect(projected).toEqual([{ result: 12 }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it.each([
    [false, 0], [true, 1], ['-5.5', -5.5], ['2.5e2', 250],
    ['7.08263e-317', 7.08263e-317], [null, null], ['$missing', null],
  ])('converts %j', async (input, expected) => {
    const found = await f.collection.find({ $expr: { $eq: [{ $toDouble: input }, expected] } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it.each([
    ['', 'Empty string'],
    [' ', 'Leading whitespace'],
    ['0b10', 'Did not consume whole string'],
    ['2.5C', 'Failed to parse number'],
    ['0x12', 'Illegal hexadecimal'],
    [{ $literal: {} }, 'Unsupported conversion'],
  ])('rejects invalid input %j', async (input, message) => {
    const operation = f.collection.find({ $expr: { $toDouble: input } }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 241, message: expect.stringContaining(message) });
  });
});
