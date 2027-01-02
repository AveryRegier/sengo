import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Binary } from 'bson';
import { MongoServerError } from '../../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';
describe('$toUUID query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('to-uuid'); });
  afterEach(async () => { await f.client.close(); });
  it('converts UUID strings to BinData subtype 4', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $type: { $toUUID: '$uuidText' } } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $subtype: { $toUUID: '$uuidText' } }, 4] } }).toArray();
    expect(projected).toEqual([{ result: 'binData' }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it('converts UUID bytes and returns null for null or missing input', async () => {
    const uuid = new Binary(Buffer.from('00112233445566778899aabbccddeeff', 'hex'), 4);
    const found = await f.collection.find({ $expr: { $and: [
      { $eq: [{ $toUUID: '00112233-4455-6677-8899-aabbccddeeff' }, { $literal: uuid }] },
      { $eq: [{ $toUUID: null }, null] },
      { $eq: [{ $toUUID: '$missing' }, null] },
    ] } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it('rejects malformed UUID strings', async () => {
    const operation = f.collection.find({ $expr: { $toUUID: '00112233' } }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 241, message: expect.stringContaining('Invalid UUID string') });
  });
});
