import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Binary } from 'bson';
import { MongoServerError } from '../../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';

describe('$hexHash query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('hex-hash-expression'); });
  afterEach(async () => { await fixture.client.close(); });
  it('returns uppercase hexadecimal sha256 hash', async () => {
    const projected = await fixture.collection.find({ _id: 'r1' }, {
      projection: { _id: 0, result: { $hexHash: { input: '$name', algorithm: 'sha256' } } },
    }).toArray();
    const filtered = await fixture.collection.find({
      $expr: { $eq: [{ $hexHash: { input: '$name', algorithm: 'sha256' } }, '74E1F9F3AD4FD9AA5A32208FA67142ED25AB9F139483992434882BD9DF26B071'] },
    }).toArray();
    expect(projected).toEqual([{ result: '74E1F9F3AD4FD9AA5A32208FA67142ED25AB9F139483992434882BD9DF26B071' }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it.each([
    ['md5', '', 'D41D8CD98F00B204E9800998ECF8427E'],
    ['md5', 'café', '07117FE4A1EBD544965DC19573183DA2'],
    ['md5', new Binary(Buffer.from([1, 2, 3])), '5289DF737DF57326FCDD22597AFB1FAC'],
    ['sha256', '', 'E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855'],
    ['sha256', 'café', '850F7DC43910FF890F8879C0ED26FE697C93A067AD93A7D50F466A7028A9BF4E'],
    ['sha256', new Binary(Buffer.from([1, 2, 3])), '039058C6F2C0CB492C533B0A4D14EF77CC0F78ABCCCED5287D84A1A2011CFB81'],
    ['xxh64', '', 'EF46DB3751D8E999'],
    ['xxh64', 'café', '9A40A9B974D85A6A'],
    ['xxh64', new Binary(Buffer.from([1, 2, 3])), '743E13EE0C4EE5A5'],
  ])('hashes %j input %j', async (algorithm, input, expected) => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $hexHash: { input, algorithm } }, expected] },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it.each([null, '$missing'])('returns null for %j input', async input => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $hexHash: { input, algorithm: 'sha256' } }, null] },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it.each([
    [{ input: 5, algorithm: 'sha256' }, 10754000, 'valid UTF-8 string or binData'],
    [{ input: 'x', algorithm: 'bad' }, 10754002, 'only supported algorithms'],
    [{ input: 'x' }, 9, "Missing 'algorithm'"],
    [{ algorithm: 'sha256' }, 9, "Missing 'input'"],
  ])('rejects invalid arguments %j', async (args, code, message) => {
    const operation = fixture.collection.find({ $expr: { $hexHash: args } }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code, message: expect.stringContaining(message) });
  });
});
