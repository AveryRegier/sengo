import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ObjectId } from 'bson';
import { MongoServerError } from '../../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';
describe('$toObjectId query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('to-object-id'); });
  afterEach(async () => { await f.client.close(); });
  it('converts 24-character hexadecimal strings', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $toString: { $toObjectId: '$objectIdText' } } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $toString: { $toObjectId: '$objectIdText' } }, '64b8f12a8a3f123456789abc'] } }).toArray();
    expect(projected).toEqual([{ result: '64b8f12a8a3f123456789abc' }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it.each([
    ['64b8f12a8a3f123456789abc', new ObjectId('64b8f12a8a3f123456789abc')],
    ['64B8F12A8A3F123456789ABC', new ObjectId('64b8f12a8a3f123456789abc')],
    [null, null], ['$missing', null],
  ])('converts %j', async (input, expected) => {
    const found = await f.collection.find({ $expr: { $eq: [{ $toObjectId: input }, { $literal: expected }] } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it.each([
    ['123', 'Invalid string length'],
    ['64b8f12a8a3f123456789abz', 'Invalid character'],
  ])('rejects invalid input %j', async (input, message) => {
    const operation = f.collection.find({ $expr: { $toObjectId: input } }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 241, message: expect.stringContaining(message) });
  });
});
