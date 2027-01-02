import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';

describe('$rand query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('rand-expression'); });
  afterEach(async () => { await fixture.client.close(); });
  it('returns a value in [0,1) in projection and $expr', async () => {
    const projected = await fixture.collection.find({ _id: 'r1' }, {
      projection: { _id: 0, result: { $rand: {} } },
    }).toArray();
    const filtered = await fixture.collection.find({
      $expr: { $and: [{ $gte: [{ $rand: {} }, 0] }, { $lt: [{ $rand: {} }, 1] }] },
    }).toArray();
    const value = projected[0]?.result;
    expect(typeof value).toBe('number');
    expect(value as number).toBeGreaterThanOrEqual(0);
    expect(value as number).toBeLessThan(1);
    expect(filtered.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it.each([
    [null, 10065, 'expected an object'],
    [1, 10065, 'expected an object'],
    [{ x: 1 }, 3040501, 'does not currently accept arguments'],
  ])('rejects invalid arguments %j', async (input, code, message) => {
    const operation = fixture.collection.find({ $expr: { $rand: input } }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code, message: expect.stringContaining(message) });
  });
});
