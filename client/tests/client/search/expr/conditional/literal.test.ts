import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

type Product = {
  _id: string;
  category: string;
  rank: number;
  code: string;
};

describe('$literal query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<Product>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Product>('literal-products');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      { _id: 'a', category: 'sample', rank: 3, code: '$price' },
      { _id: 'b', category: 'sample', rank: 2, code: 'plain' },
      { _id: 'c', category: 'sample', rank: 1, code: '$quantity' },
    ]);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('treats a dollar-prefixed string as a literal value', async () => {
    const found = await collection.find({
      $expr: { $eq: ['$code', { $literal: '$price' }] },
    } as any).toArray();

    expect(found.map(product => product._id)).toEqual(['a']);
  });

  it('returns expression-shaped objects without evaluating them', async () => {
    const found = await collection.find({
      $expr: {
        $eq: [
          { $literal: { $add: [1, 2] } },
          { $literal: { $add: [1, 2] } },
        ],
      },
    } as any, { sort: { _id: 1 } }).toArray();

    expect(found.map(product => product._id)).toEqual(['a', 'b', 'c']);
  });

  it('supports scalar and null literal values', async () => {
    const scalar = await collection.find({
      $expr: { $eq: [{ $literal: 1 }, 1] },
    } as any, { sort: { _id: 1 } }).toArray();
    const nullValue = await collection.find({
      $expr: { $eq: [{ $literal: null }, null] },
    } as any, { sort: { _id: 1 } }).toArray();

    expect(scalar.map(product => product._id)).toEqual(['a', 'b', 'c']);
    expect(nullValue.map(product => product._id)).toEqual(['a', 'b', 'c']);
  });

  it('preserves indexed sort and limit performance around literal comparison', async () => {
    await collection.createIndex({ category: 1, rank: 1 });
    s3sim.clearLogs();

    const explain = await collection.find({
      category: 'sample',
      $expr: { $eq: ['$code', { $literal: '$price' }] },
    } as any, {
      sort: { rank: -1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(explain.result?.map(product => product._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
