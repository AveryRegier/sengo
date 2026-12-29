import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

describe.each(['memory', 's3'])('$ne matching (%s)', backend => {
  it('compares scalar, array, nested array and document values without coercion', async () => {
    const collection = new SengoClient().db(backend).collection<{ value?: unknown }>('ne-values');
    const s3sim = new S3BucketSimulator();
    if (backend === 's3') (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    for (const doc of [
      { _id: 'number', value: 7 },
      { _id: 'string', value: '7' },
      { _id: 'array', value: [2, 7] },
      { _id: 'nested', value: [[2, 7], 3] },
      { _id: 'reverse', value: [7, 2] },
      { _id: 'empty', value: [] },
      { _id: 'null', value: null },
      { _id: 'null-array', value: [null, 7] },
      { _id: 'object', value: { a: 1, b: 2 } },
      { _id: 'object-reversed', value: { b: 2, a: 1 } },
      { _id: 'missing' },
    ]) await collection.insertOne(doc);

    const ids = async (filter: Record<string, unknown>) =>
      (await collection.find(filter).toArray()).map(doc => doc._id).sort();

    expect(await ids({ value: { $ne: 7 } })).toEqual([
      'empty', 'missing', 'nested', 'null', 'object', 'object-reversed', 'string',
    ]);
    expect(await ids({ value: { $ne: [2, 7] } })).toEqual([
      'empty', 'missing', 'null', 'null-array', 'number', 'object', 'object-reversed', 'reverse', 'string',
    ]);
    expect(await ids({ value: { $ne: null } })).toEqual([
      'array', 'empty', 'nested', 'number', 'object', 'object-reversed', 'reverse', 'string',
    ]);
    expect(await ids({ value: { $ne: { a: 1, b: 2 } } })).toContain('object-reversed');
    expect(await ids({ value: { $ne: { a: 1, b: 2 } } })).not.toContain('object');
    expect(await ids({ value: { $not: { $ne: 7 } } })).toEqual(['array', 'null-array', 'number', 'reverse']);
    expect(await ids({ $nor: [{ value: { $ne: 7 } }] })).toEqual(['array', 'null-array', 'number', 'reverse']);
  });

  it('handles missing and array-traversed dotted paths, including null', async () => {
    const collection = new SengoClient().db(backend).collection<{ parts?: unknown }>('ne-paths');
    const s3sim = new S3BucketSimulator();
    if (backend === 's3') (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    for (const doc of [
      { _id: 'missing' },
      { _id: 'null', parts: null },
      { _id: 'empty', parts: [] },
      { _id: 'scalars', parts: [1, null] },
      { _id: 'complete', parts: [{ code: 7 }, { code: 8 }] },
      { _id: 'partial', parts: [{ code: 7 }, {}] },
      { _id: 'null-value', parts: [{ code: null }, { code: 8 }] },
    ]) await collection.insertOne(doc);

    const ids = async (filter: Record<string, unknown>) =>
      (await collection.find(filter).toArray()).map(doc => doc._id).sort();
    expect(await ids({ 'parts.code': { $ne: 7 } })).toEqual(['empty', 'missing', 'null', 'null-value', 'scalars']);
    expect(await ids({ 'parts.code': { $not: { $ne: 7 } } })).toEqual(['complete', 'partial']);
    expect(await ids({ $nor: [{ 'parts.code': { $ne: 7 } }] })).toEqual(['complete', 'partial']);
    expect(await ids({ 'parts.code': { $ne: null } })).toEqual(['complete', 'empty', 'scalars']);
    expect(await ids({ 'parts.code': { $not: { $ne: null } } })).toEqual(['missing', 'null', 'null-value', 'partial']);
  });

  it('returns all matches with an index and for count and writes', async () => {
    const collection = new SengoClient().db(backend).collection<{ code?: unknown; group: string; hit?: boolean }>('ne-index');
    const s3sim = new S3BucketSimulator();
    if (backend === 's3') (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    for (const doc of [
      { _id: 'scalar', code: 7, group: 'a' },
      { _id: 'null-first', code: [null, 7], group: 'a' },
      { _id: 'later', code: [2, 7], group: 'a' },
      { _id: 'different', code: [7, 2], group: 'a' },
      { _id: 'other', code: 8, group: 'a' },
    ]) await collection.insertOne(doc);
    await collection.createIndex({ code: 1 });
    await collection.createIndex({ group: 1, code: 1 });

    for (const filter of [
      { code: { $not: { $ne: 7 } } },
      { $nor: [{ code: { $ne: 7 } }] },
      { group: 'a', code: { $not: { $ne: 7 } } },
    ]) {
      expect((await collection.find(filter).toArray()).map(doc => doc._id).sort())
        .toEqual(['different', 'later', 'null-first', 'scalar']);
      expect(await collection.countDocuments(filter)).toBe(4);
    }
    expect((await collection.find({ group: 'a', code: { $ne: 7 } }).toArray()).map(doc => doc._id))
      .toEqual(['other']);
    expect(await collection.countDocuments({ group: 'a', code: { $ne: 7 } })).toBe(1);
    const limited = await collection.find(
      { $nor: [{ code: { $ne: 7 } }] },
      { sort: { _id: 1 }, limit: 2, explain: 'executionStats' },
    );
    expect(limited.result?.map(doc => doc._id)).toEqual(['different', 'later']);
    expect(limited.executionStats?.stage).toBe('COLLECTION_SCAN');
    const result = await collection.updateMany({ $nor: [{ code: { $ne: 7 } }] }, { $set: { hit: true } });
    expect(result.matchedCount).toBe(4);
  });

  it('does not trust an unrelated index that omits an array match', async () => {
    const collection = new SengoClient().db(backend).collection<{ group: unknown; code: unknown }>('ne-other-index');
    const s3sim = new S3BucketSimulator();
    if (backend === 's3') (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    await collection.insertOne({ _id: 'omitted', group: [null, 'a'], code: [2, 7] });
    await collection.insertOne({ _id: 'indexed', group: 'a', code: 7 });
    await collection.createIndex({ group: 1 });
    const filter = { group: 'a', code: { $not: { $ne: 7 } } };
    expect((await collection.find(filter).toArray()).map(doc => doc._id).sort()).toEqual(['indexed', 'omitted']);
    expect(await collection.countDocuments(filter)).toBe(2);
  });

  it('matches inequality on _id without treating it as an exact lookup', async () => {
    const collection = new SengoClient().db(backend).collection<{ value: number }>('ne-id');
    const s3sim = new S3BucketSimulator();
    if (backend === 's3') (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    await collection.insertOne({ _id: 'a', value: 1 });
    await collection.insertOne({ _id: 'b', value: 2 });
    expect((await collection.find({ _id: { $ne: 'a' } }).toArray()).map(doc => doc._id)).toEqual(['b']);
    expect(await collection.countDocuments({ _id: { $ne: 'a' } })).toBe(1);
  });
});
