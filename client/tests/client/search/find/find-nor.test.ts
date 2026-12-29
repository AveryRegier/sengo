import { beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import type { SengoCollection } from '../../../../src/client/collection';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Recipe = {
  cuisine?: string;
  rating?: number;
  seasonal?: boolean;
};

describe('$nor query operator', () => {
  let collection: SengoCollection<Recipe>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    collection = new SengoClient().db('s3').collection<Recipe>('recipes');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    for (const recipe of [
      { _id: 'pasta', cuisine: 'Italian', rating: 5, seasonal: false },
      { _id: 'soup', cuisine: 'Italian', rating: 3, seasonal: true },
      { _id: 'rice', cuisine: 'Italian', rating: 2, seasonal: false },
      { _id: 'stew', cuisine: 'Irish', rating: 4, seasonal: false },
      { _id: 'salad' },
    ]) await collection.insertOne(recipe);
  });

  it('matches documents failing every clause, including missing fields', async () => {
    const docs = await collection.find({ $nor: [{ rating: 5 }, { seasonal: true }] }).toArray();
    expect(docs.map(doc => doc._id).sort()).toEqual(['rice', 'salad', 'stew']);
  });

  it('combines multiple comparisons and respects $exists in negated clauses', async () => {
    const docs = await collection.find({
      $nor: [
        { rating: { $lt: 3 } },
        { rating: { $exists: false } },
        { seasonal: true },
        { seasonal: { $exists: false } },
      ],
    }).toArray();
    expect(docs.map(doc => doc._id).sort()).toEqual(['pasta', 'stew']);
  });

  it('handles nested logical operators and multi-field clauses', async () => {
    const docs = await collection.find({
      $and: [
        { $nor: [{ cuisine: 'Irish' }, { cuisine: 'Italian', seasonal: true }] },
        { $or: [{ rating: { $gte: 4 } }, { rating: { $exists: false } }] },
      ],
    }).toArray();
    expect(docs.map(doc => doc._id).sort()).toEqual(['pasta', 'salad']);
    expect(await collection.find({ $nor: [{ $nor: [{ cuisine: 'Italian' }] }] }).toArray())
      .toHaveLength(3);
  });

  it('rejects invalid $nor operands even in nested queries or empty collections', async () => {
    for (const operand of [[], null, {}, [null], ['bad'], [[]]]) {
      await expect(collection.find({ $nor: operand }).toArray()).rejects.toThrow('$nor');
    }
    await expect(collection.find({ $and: [{ $nor: [] }] }).toArray()).rejects.toThrow('$nor');
    await expect(collection.find({ $nor: [{ $or: [] }] }).toArray()).rejects.toThrow('$or');
    await expect(collection.find({ $nor: [{ $or: [null] }] }).toArray()).rejects.toThrow('$or');
    const empty = new SengoClient().db('memory').collection<Recipe>('empty');
    await expect(empty.find({ $or: [{ $nor: [] }] }).toArray()).rejects.toThrow('$nor');
    await expect(empty.find({ $nor: [{ rating: { $not: 3 } }] }).toArray()).rejects.toThrow('$not');
  });

  it('evaluates regular expressions inside nested negated clauses', async () => {
    const excludedItalian = await collection.find({
      $nor: [{ cuisine: { $regex: '^I' } }],
    }, { sort: { _id: 1 } }).toArray();
    const includedItalian = await collection.find({
      $nor: [{ $or: [{ cuisine: { $not: { $regex: '^I' } } }] }],
    }, { sort: { _id: 1 } }).toArray();

    expect(excludedItalian.map(doc => doc._id)).toEqual(['salad']);
    expect(includedItalian.map(doc => doc._id)).toEqual(['pasta', 'rice', 'soup', 'stew']);
  });

  it('keeps existing indexed equality, membership, count, sorting and limit fast paths', async () => {
    await collection.createIndex({ cuisine: 1, rating: 1 });
    s3sim.clearLogs();
    const found = await collection.find(
      { cuisine: { $in: ['Irish', 'Italian'] }, rating: { $gte: 3 } },
      { sort: { rating: 1 }, limit: 1 },
    ).toArray();
    expect(found.map(doc => doc._id)).toEqual(['soup']);
    expect(s3sim.getLogs().filter(log => log.command === 'getObject' && log.key.includes('/data/'))).toHaveLength(1);
    expect(s3sim.getLogs().filter(log => log.command === 'headObject' && log.key.includes('/indices/'))).toHaveLength(2);
    s3sim.clearLogs();
    expect(await collection.countDocuments({ cuisine: 'Italian' })).toBe(3);
    expect(s3sim.getLogs().filter(log => log.command === 'getObject' && log.key.includes('/data/'))).toHaveLength(0);
    expect(s3sim.getLogs().filter(log => log.command === 'headObject' && log.key.includes('/indices/'))).toHaveLength(1);
  });

  it('scans negated inequality and applies remaining clauses before limiting', async () => {
    await collection.createIndex({ cuisine: 1, rating: 1 });
    s3sim.clearLogs();
    const query = { $nor: [{ cuisine: { $ne: 'Italian' } }, { rating: { $lt: 3 } }] };
    const result = await collection.find(query, { sort: { rating: 1 }, limit: 1, explain: 'executionStats' });
    expect(result.result?.map(doc => doc._id)).toEqual(['soup']);
    expect(result.executionStats?.stage).toBe('COLLECTION_SCAN');
    expect(result.executionStats?.documentsLoaded).toBe(5);
    expect(result.executionStats?.expressionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({
        field: '$nor', operator: '$nor', implemented: true, appliedAt: 'postLoad',
        note: 'top-level $nor evaluated after load',
      }),
      expect.objectContaining({ field: 'cuisine', operator: '$ne', appliedAt: 'postLoad' }),
    ]));
    expect(s3sim.getLogs().filter(log => log.command === 'getObject' && log.key.includes('/data/'))).toHaveLength(5);
    expect(s3sim.getLogs().filter(log => log.command === 'headObject' && log.key.includes('/indices/'))).toHaveLength(0);

    s3sim.clearLogs();
    expect(await collection.countDocuments(query)).toBe(2);
    expect(s3sim.getLogs().filter(log => log.command === 'getObject' && log.key.includes('/data/'))).toHaveLength(5);

    const reopened = new SengoClient().db('s3').collection<Recipe>('recipes');
    (reopened.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    await reopened.listIndexes();
    s3sim.clearLogs();
    const cold = await reopened.find(query, { sort: { rating: 1 }, limit: 1 }).toArray();
    expect(cold.map(doc => doc._id)).toEqual(['soup']);
    expect(s3sim.getLogs().filter(log => log.command === 'getObject' && log.key.includes('/indices/'))).toHaveLength(0);
    expect(s3sim.getLogs().filter(log => log.command === 'getObject' && log.key.includes('/data/'))).toHaveLength(5);
  });

  it('retains the original filter for equality index collisions and does not narrow complex clauses', async () => {
    const indexed = new SengoClient().db('s3').collection<{ code?: unknown; flag?: boolean }>('nor-values');
    (indexed.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    for (const doc of [
      { _id: 'number', code: 7, flag: true },
      { _id: 'string', code: '7', flag: true },
      { _id: 'array', code: [7], flag: false },
      { _id: 'other', code: 8, flag: false },
      { _id: 'missing', flag: false },
    ]) await indexed.insertOne(doc);
    await indexed.createIndex({ code: 1 });
    s3sim.clearLogs();
    const result = await indexed.find({ $nor: [{ code: { $ne: 7 } }] }, { explain: 'executionStats' });
    expect(result.result?.map(doc => doc._id).sort()).toEqual(['array', 'number']);
    expect(result.executionStats?.stage).toBe('COLLECTION_SCAN');
    expect(result.executionStats?.documentsLoaded).toBe(5);
    expect(await indexed.countDocuments({ $nor: [{ code: { $ne: 7 } }] })).toBe(2);

    const complex = await indexed.find({ $nor: [{ code: { $ne: 7 }, flag: true }] }).toArray();
    expect(complex.map(doc => doc._id).sort()).toEqual(['array', 'missing', 'number', 'other']);
  });

  it('does not use an unsafe dotted-array equality candidate', async () => {
    const indexed = new SengoClient().db('s3').collection<{ parts: Array<{ code: string | null }> }>('nor-paths');
    (indexed.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    await indexed.insertOne({ _id: 'mixed', parts: [{ code: null }, { code: 'x' }] });
    await indexed.createIndex({ 'parts.code': 1 });
    const result = await indexed.find({ $nor: [{ 'parts.code': { $ne: 'x' } }] }, { explain: 'executionStats' });
    expect(result.result?.map(doc => doc._id)).toEqual(['mixed']);
    expect(result.executionStats?.stage).toBe('COLLECTION_SCAN');
  });

  it('uses the natural _id lookup for a negated _id inequality', async () => {
    s3sim.clearLogs();
    const result = await collection.find(
      { $nor: [{ _id: { $ne: 'pasta' } }, { seasonal: true }] },
      { explain: 'executionStats' },
    );
    expect(result.result?.map(doc => doc._id)).toEqual(['pasta']);
    expect(result.executionStats?.stage).toBe('ID_LOOKUP');
    expect(result.executionStats?.documentsLoaded).toBe(1);
    expect(s3sim.getLogs().filter(log => log.command === 'getObject' && log.key.includes('/data/'))).toHaveLength(1);
  });

  it('works on memory collections and does not optimize empty equality keys', async () => {
    const memory = new SengoClient().db('memory').collection<{ code?: string }>('nor-memory');
    await memory.insertOne({ _id: 'empty', code: '' });
    await memory.insertOne({ _id: 'a', code: 'a' });
    await memory.insertOne({ _id: 'b', code: 'b' });
    await memory.insertOne({ _id: 'missing' });
    await memory.createIndex({ code: 1 });
    expect((await memory.find({ $nor: [{ code: { $ne: 'a' } }] }).toArray()).map(doc => doc._id)).toEqual(['a']);
    expect((await memory.find({ $nor: [{ code: { $ne: '' } }] }).toArray()).map(doc => doc._id)).toEqual(['empty']);
  });

  it('applies $nor filters to count and write operations', async () => {
    const filter = { $nor: [{ cuisine: { $ne: 'Italian' } }, { seasonal: true }] };
    expect(await collection.countDocuments(filter)).toBe(2);
    const update = await collection.updateMany(filter, { $set: { seasonal: true } });
    expect(update.matchedCount).toBe(2);
    expect((await collection.find(filter).toArray())).toEqual([]);
    const deleted = await collection.deleteOne({ $nor: [{ cuisine: 'Italian' }, { cuisine: 'Irish' }] });
    expect(deleted.deletedCount).toBe(1);
    expect(await collection.findOne({ _id: 'salad' })).toBeNull();
  });
});
