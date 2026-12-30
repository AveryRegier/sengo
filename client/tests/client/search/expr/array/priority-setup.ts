import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

export type ArrayFixtureDocument = {
  _id: string;
  category: string;
  rank: number;
  values?: unknown[] | null;
  extras?: unknown[] | null;
  unsorted?: unknown[] | null;
  teams?: Array<Record<string, unknown>> | null;
  left?: unknown[] | null;
  right?: unknown[] | null;
  pairs?: unknown[] | null;
  badPairs?: unknown[] | null;
  record?: Record<string, unknown> | null;
  start?: number;
  end?: number;
  step?: number;
  count?: number;
  scalar?: string;
};

export type ArrayFixture = {
  client: SengoClient;
  collection: SengoCollection<ArrayFixtureDocument>;
  s3sim: S3BucketSimulator;
};

export async function createArrayFixture(collectionName: string): Promise<ArrayFixture> {
  const s3sim = new S3BucketSimulator();
  const client = new SengoClient();
  const collection = client
    .db('s3')
    .collection<ArrayFixtureDocument>(collectionName);
  (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

  await collection.insertMany([
    {
      _id: 'a',
      category: 'sample',
      rank: 4,
      values: [2, 4, 6],
      extras: [8, 10],
      unsorted: [4, 1, 3],
      teams: [
        { name: 'beta', score: 2 },
        { name: 'charlie', score: 1 },
        { name: 'alpha', score: 2 },
      ],
      left: [1, 2],
      right: ['x'],
      pairs: [
        { k: 'item', v: 'tea' },
        { k: 'qty', v: 3 },
        { k: 'qty', v: 4 },
      ],
      record: { item: 'tea', qty: 3, details: { unit: 'box' } },
      start: 0,
      end: 5,
      step: 1,
      count: 2,
      scalar: 'sample',
    },
    {
      _id: 'b',
      category: 'sample',
      rank: 3,
      values: [1, 3, 5],
      extras: [7],
      unsorted: [3, 2, 1],
      teams: [
        { name: 'delta', score: 3 },
        { name: 'echo', score: 3 },
      ],
      left: [3],
      right: ['y', 'z'],
      pairs: [['item', 'coffee'], ['qty', 2]],
      badPairs: [['broken']],
      record: { item: 'coffee', qty: 2 },
      start: 2,
      end: 8,
      step: 2,
      count: 10,
      scalar: 'other',
    },
    {
      _id: 'c',
      category: 'sample',
      rank: 2,
      values: [],
      extras: [],
      unsorted: [],
      teams: [],
      left: [],
      right: [],
      pairs: [],
      record: {},
      start: 4,
      end: 4,
      step: 1,
      count: 3,
    },
    {
      _id: 'd',
      category: 'sample',
      rank: 1,
      values: null,
      extras: null,
      unsorted: null,
      teams: null,
      left: null,
      right: null,
      pairs: null,
      record: null,
      count: 2,
    },
    {
      _id: 'e',
      category: 'other',
      rank: 5,
    },
  ]);
  s3sim.clearLogs();

  return { client, collection, s3sim };
}
