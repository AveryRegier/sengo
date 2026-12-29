import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

describe.each(['memory', 's3'])('$nin matching (%s)', backend => {
  it('excludes equal scalar and array elements without coercion or type bracketing', async () => {
    const collection = new SengoClient().db(backend).collection<{ value?: unknown }>('nin-values');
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

    expect(await ids({ value: { $nin: [7] } })).toEqual([
      'empty', 'missing', 'nested', 'null', 'object', 'object-reversed', 'string',
    ]);
    expect(await ids({ value: { $nin: [[2, 7]] } })).toEqual([
      'empty', 'missing', 'null', 'null-array', 'number', 'object', 'object-reversed', 'reverse', 'string',
    ]);
    expect(await ids({ value: { $nin: [null] } })).toEqual([
      'array', 'empty', 'nested', 'number', 'object', 'object-reversed', 'reverse', 'string',
    ]);
    expect(await ids({ value: { $nin: [{ a: 1, b: 2 }] } })).toContain('object-reversed');
    expect(await ids({ value: { $nin: [{ a: 1, b: 2 }] } })).not.toContain('object');
    expect(await ids({ value: { $nin: [] } })).toHaveLength(11);
    expect(await ids({ value: { $nin: [7, 7] } })).toEqual([
      'empty', 'missing', 'nested', 'null', 'object', 'object-reversed', 'string',
    ]);
  });

  it('matches missing and null values through dotted array paths', async () => {
    const collection = new SengoClient().db(backend).collection<{ parts?: unknown }>('nin-paths');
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
    expect(await ids({ 'parts.code': { $nin: [7] } })).toEqual([
      'empty', 'missing', 'null', 'null-value', 'scalars',
    ]);
    expect(await ids({ 'parts.code': { $nin: [null] } })).toEqual([
      'complete', 'empty', 'scalars',
    ]);
  });

  it('rejects non-array operands before returning an empty result', async () => {
    const collection = new SengoClient().db(backend).collection<{ value?: unknown }>('nin-invalid');
    const s3sim = new S3BucketSimulator();
    if (backend === 's3') (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    for (const operand of [7, 'x', null, { bad: true }]) {
      await expect(collection.find({ value: { $nin: operand } } as any).toArray())
        .rejects.toThrow(/\$nin.*array/i);
    }
  });

  it('supports count and writes with the same selection semantics', async () => {
    const collection = new SengoClient().db(backend).collection<{ value?: unknown; accepted?: boolean }>(
      'nin-writes',
    );
    const s3sim = new S3BucketSimulator();
    if (backend === 's3') (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    for (const doc of [
      { _id: 'number', value: 7 },
      { _id: 'array', value: [2, 7] },
      { _id: 'nested', value: [[2, 7], 3] },
      { _id: 'null', value: null },
      { _id: 'object', value: { a: 1 } },
      { _id: 'missing' },
    ]) await collection.insertOne(doc);

    const filter = { value: { $nin: [7] } };
    expect(await collection.countDocuments(filter)).toBe(4);
    const updateResult = await collection.updateMany(filter, { $set: { accepted: true } });
    expect(updateResult.matchedCount).toBe(4);
    expect(updateResult.modifiedCount).toBe(4);
    expect((await collection.find({ accepted: true }).toArray()).map(doc => doc._id).sort())
      .toEqual(['missing', 'nested', 'null', 'object']);
  });
});

describe('$nin S3 index integration', () => {
  // Sengo treats missing final index fields as null/empty here rather than loading every candidate.
  // This intentionally prioritizes bounded S3 document-read costs for $nin sort/limit queries.
  it('retains missing final-field values when sorting and limiting through a compound index', async () => {
    const s3sim = new S3BucketSimulator();
    const collection = new SengoClient().db('s3').collection<{
      group: string;
      priority?: number;
    }>('nin-index');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    for (const doc of [
      { _id: 'low', group: 'work', priority: 10 },
      { _id: 'excluded', group: 'work', priority: 20 },
      { _id: 'high', group: 'work', priority: 30 },
      { _id: 'missing', group: 'work' },
    ]) await collection.insertOne(doc);
    await collection.createIndex({ group: 1, priority: 1 });
    s3sim.clearLogs();

    const result = await collection.find(
      { group: 'work', priority: { $nin: [20] } },
      { sort: { priority: 1 }, limit: 2 },
    ).toArray();

    expect(result.map(doc => doc._id)).toEqual(['missing', 'low']);
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(2);
  });
});
