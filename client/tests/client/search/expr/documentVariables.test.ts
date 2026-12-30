import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import type { SengoCollection } from '../../../../src/client/collection';
import { MongoServerError } from '../../../../src/errors';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Job = {
  _id: string;
  category: string;
  rank: number;
  estimate: number;
  details: {
    label: string;
  };
  checkpoints: number[];
};

describe('document variables in query expressions', () => {
  let client: SengoClient;
  let collection: SengoCollection<Job>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Job>('document-variable-jobs');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      {
        _id: 'a',
        category: 'sample',
        rank: 3,
        estimate: 8,
        details: { label: 'cedar' },
        checkpoints: [2, 5],
      },
      {
        _id: 'b',
        category: 'sample',
        rank: 2,
        estimate: 3,
        details: { label: 'maple' },
        checkpoints: [1],
      },
      {
        _id: 'c',
        category: 'other',
        rank: 1,
        estimate: 5,
        details: { label: 'birch' },
        checkpoints: [],
      },
    ]);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('resolves ROOT and CURRENT to the processed document and dotted fields', async () => {
    const root = await collection.find({
      $expr: {
        $eq: ['$$ROOT.details.label', '$details.label'],
      },
    } as any, { sort: { _id: 1 } }).toArray();
    const current = await collection.find({
      $expr: {
        $eq: ['$$CURRENT.details.label', '$details.label'],
      },
    } as any, { sort: { _id: 1 } }).toArray();

    expect(root.map(job => job._id)).toEqual(['a', 'b', 'c']);
    expect(current.map(job => job._id)).toEqual(['a', 'b', 'c']);
  });

  it('lets CURRENT rebinding change single-dollar paths without changing ROOT', async () => {
    const rebound = await collection.find({
      $expr: {
        $let: {
          vars: {
            CURRENT: {
              estimate: 99,
              details: { label: 'temporary' },
            },
          },
          in: { $eq: ['$estimate', 99] },
        },
      },
    } as any, { sort: { _id: 1 } }).toArray();
    const originalRoot = await collection.find({
      $expr: {
        $let: {
          vars: {
            CURRENT: {
              estimate: 99,
              details: { label: 'temporary' },
            },
          },
          in: {
            $eq: ['$$ROOT.details.label', 'cedar'],
          },
        },
      },
    } as any).toArray();

    expect(rebound.map(job => job._id)).toEqual(['a', 'b', 'c']);
    expect(originalRoot.map(job => job._id)).toEqual(['a']);
  });

  it('keeps CURRENT on the root document inside array element scopes', async () => {
    const found = await collection.find({
      $expr: {
        $eq: [
          {
            $map: {
              input: '$checkpoints',
              as: 'checkpoint',
              in: { $add: ['$$checkpoint', '$$CURRENT.estimate'] },
            },
          },
          [10, 13],
        ],
      },
    } as any).toArray();

    expect(found.map(job => job._id)).toEqual(['a']);
  });

  it('treats REMOVE and dotted REMOVE paths as missing values', async () => {
    const removed = await collection.find({
      _id: 'a',
      $expr: {
        $eq: [
          {
            $setField: {
              field: 'estimate',
              input: '$$ROOT',
              value: '$$REMOVE',
            },
          },
          {
            _id: 'a',
            category: 'sample',
            rank: 3,
            details: { label: 'cedar' },
            checkpoints: [2, 5],
          },
        ],
      },
    } as any).toArray();
    const missing = await collection.find({
      _id: 'a',
      $expr: {
        $eq: [{ $ifNull: ['$$REMOVE', 'fallback'] }, 'fallback'],
      },
    } as any).toArray();
    const missingPath = await collection.find({
      _id: 'a',
      $expr: {
        $eq: [
          { $ifNull: ['$$REMOVE.unavailable', 'fallback'] },
          'fallback',
        ],
      },
    } as any).toArray();

    expect(removed.map(job => job._id)).toEqual(['a']);
    expect(missing.map(job => job._id)).toEqual(['a']);
    expect(missingPath.map(job => job._id)).toEqual(['a']);
  });

  it.each([
    [
      'an undefined variable',
      { $eq: ['$$unavailable', 1] },
      17276,
      'Use of undefined variable: unavailable',
    ],
    [
      'ROOT as a let variable',
      { $let: { vars: { ROOT: 1 }, in: '$$ROOT' } },
      9,
      "'ROOT' starts with an invalid character for a user variable name",
    ],
  ] as const)('rejects %s', async (_label, expression, code, message) => {
    const operation = collection.find({
      _id: 'a',
      $expr: expression,
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code,
      message: expect.stringContaining(message),
    });
  });

  it('preserves indexed sort and limit performance around document variables', async () => {
    await collection.createIndex({ category: 1, rank: 1 });
    s3sim.clearLogs();

    const explain = await collection.find({
      category: 'sample',
      $expr: { $eq: ['$$ROOT.details.label', 'cedar'] },
    } as any, {
      sort: { rank: -1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(explain.result?.map(job => job._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
