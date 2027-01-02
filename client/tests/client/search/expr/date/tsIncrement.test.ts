import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';
describe('$tsIncrement query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('ts-increment'); });
  afterEach(async () => { await f.client.close(); });
  it('gets increment ordinal and null for missing timestamps', async () => {
    const found = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $tsIncrement: '$stamp' } } }).toArray();
    const missing = await f.collection.find({ _id: 'r2' }, { projection: { _id: 0, result: { $tsIncrement: '$stamp' } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $tsIncrement: '$stamp' }, 7] } }).toArray();
    expect(found).toEqual([{ result: 7 }]);
    expect(missing).toEqual([{ result: null }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it('returns null for null input', async () => {
    const found = await f.collection.find({ $expr: { $eq: [{ $tsIncrement: null }, null] } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it('rejects non-timestamp input', async () => {
    const operation = f.collection.find({ $expr: { $tsIncrement: 'text' } }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 5687302, message: expect.stringContaining('must be a timestamp') });
  });
});
