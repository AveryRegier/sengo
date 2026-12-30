import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { MongoServerError } from '../../../../../src/errors';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

type Profile = {
  _id: string;
  category: string;
  rank: number;
  primary?: Record<string, unknown> | null;
  secondary?: Record<string, unknown> | null;
  revisions?: Array<Record<string, unknown> | null> | null;
};

describe('$mergeObjects query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<Profile>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Profile>('merge-object-profiles');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      {
        _id: 'a',
        category: 'sample',
        rank: 3,
        primary: { name: 'cedar', shared: 'first' },
        secondary: { score: 2, shared: 'last' },
        revisions: [
          { name: 'cedar', shared: 'first' },
          null,
          { score: 2, shared: 'last' },
        ],
      },
      {
        _id: 'b',
        category: 'sample',
        rank: 2,
        primary: null,
        secondary: null,
        revisions: [null, null],
      },
      { _id: 'c', category: 'sample', rank: 1, revisions: [] },
    ]);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('merges expression operands and keeps the last conflicting field', async () => {
    const found = await collection.find({
      $expr: {
        $eq: [
          { $mergeObjects: ['$primary', '$secondary'] },
          { name: 'cedar', shared: 'last', score: 2 },
        ],
      },
    } as any).toArray();

    expect(found.map(profile => profile._id)).toEqual(['a']);
  });

  it('merges an array operand while ignoring null entries', async () => {
    const found = await collection.find({
      $expr: {
        $eq: [
          { $mergeObjects: '$revisions' },
          { name: 'cedar', shared: 'last', score: 2 },
        ],
      },
    } as any).toArray();

    expect(found.map(profile => profile._id)).toEqual(['a']);
  });

  it('returns an empty object when every input is empty, null, or missing', async () => {
    const found = await collection.find({
      $expr: { $eq: [{ $mergeObjects: '$revisions' }, {}] },
    } as any, { sort: { _id: 1 } }).toArray();

    expect(found.map(profile => profile._id)).toEqual(['b', 'c']);
  });

  it('rejects scalar inputs', async () => {
    const operation = collection.find({
      _id: 'a',
      $expr: { $mergeObjects: [{ name: 'cedar' }, 7] },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 40400,
      message: expect.stringContaining(
        '$mergeObjects requires object inputs',
      ),
    });
  });

  it('preserves indexed sort and limit performance around object merging', async () => {
    await collection.createIndex({ category: 1, rank: 1 });
    s3sim.clearLogs();

    const explain = await collection.find({
      category: 'sample',
      $expr: {
        $eq: [
          { $mergeObjects: ['$primary', '$secondary'] },
          { name: 'cedar', shared: 'last', score: 2 },
        ],
      },
    } as any, {
      sort: { rank: -1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(explain.result?.map(profile => profile._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
