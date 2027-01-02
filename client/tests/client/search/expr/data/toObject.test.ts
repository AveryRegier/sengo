import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';
describe('$toObject query expression', () => {
  let f: ExpressionFixture;
  beforeEach(async () => { f = await createExpressionFixture('to-object'); });
  afterEach(async () => { await f.client.close(); });
  it('parses valid JSON object strings', async () => {
    const projected = await f.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $toObject: '$objectText' } } }).toArray();
    const filtered = await f.collection.find({ $expr: { $eq: [{ $getField: { field: 'count', input: { $toObject: '$objectText' } } }, 2] } }).toArray();
    expect(projected).toEqual([{ result: { name: 'Aurora', count: 2 } }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it.each([
    ['{}', {}], ['{"x":1,"x":3}', { x: 3 }],
    ['{"a":[1,null],"b":{"c":true}}', { a: [1, null], b: { c: true } }],
    ['{"v":{"$oid":"64b8f12a8a3f123456789abc"}}', { v: { $oid: '64b8f12a8a3f123456789abc' } }],
    [null, null], ['$missing', null],
  ])('converts %j', async (input, expected) => {
    const found = await f.collection.find({ $expr: { $eq: [{ $toObject: input }, { $literal: expected }] } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it.each([
    ['[]', "expected type 'object'"], ['{"x":1,}', 'valid JSON'],
    ['123', 'valid JSON'], [5, 'Unsupported conversion'],
  ])('rejects invalid input %j', async (input, message) => {
    const operation = f.collection.find({ $expr: { $toObject: input } }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 241, message: expect.stringContaining(message) });
  });
});
