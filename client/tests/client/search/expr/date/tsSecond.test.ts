import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';
describe('$tsSecond query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('ts-second'); });
  afterEach(async () => { await f.client.close(); });
  it('gets timestamp seconds and null for missing timestamps', async () => {
    const found = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $tsSecond: '$stamp' } } }).toArray();
    const missing = await f.collection.find({ _id: 'r2' }, { projection: { _id: 0, result: { $tsSecond: '$stamp' } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $tsSecond: '$stamp' }, 1700000000] } }).toArray();
    expect(found).toEqual([{ result: 1700000000 }]);
    expect(missing).toEqual([{ result: null }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it('returns null for missing input', async () => {
    const found = await f.collection.find({ $expr: { $eq: [{ $tsSecond: '$missing' }, null] } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it('rejects non-timestamp input', async () => {
    const operation = f.collection.find({ $expr: { $tsSecond: 7 } }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 5687301, message: expect.stringContaining('must be a timestamp') });
  });
});
