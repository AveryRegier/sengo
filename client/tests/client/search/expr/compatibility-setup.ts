import { Binary, Timestamp } from 'bson';
import { SengoClient } from '../../../../src/client/client';
import type { SengoCollection } from '../../../../src/client/collection';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

export type ExpressionFixtureDoc = {
  _id: string;
  name: string;
  description: string;
  scores: number[];
  pieces: number;
  decimal: number;
  stamp?: Timestamp;
  binary?: Binary;
  objectText?: string;
  objectIdText?: string;
  uuidText?: string;
  vectorA?: number[];
  vectorB?: number[];
  missing?: unknown;
  result?: unknown;
};

export type ExpressionFixture = {
  client: SengoClient;
  collection: SengoCollection<ExpressionFixtureDoc>;
  s3sim: S3BucketSimulator;
};

export async function createExpressionFixture(name: string): Promise<ExpressionFixture> {
  const s3sim = new S3BucketSimulator();
  const client = new SengoClient();
  const collection = client.db('s3').collection<ExpressionFixtureDoc>(name);
  s3sim.attach(collection);

  await collection.insertMany([
    {
      _id: 'r1',
      name: 'Cafe Aurora',
      description: 'line one line',
      scores: [72, 91, 88, 95, 61],
      pieces: 12,
      decimal: 2.75,
      stamp: new Timestamp({ t: 1700000000, i: 7 }),
      binary: new Binary(Buffer.from([1, 2, 3])),
      objectText: '{"name":"Aurora","count":2}',
      objectIdText: '64b8f12a8a3f123456789abc',
      uuidText: '00112233-4455-6677-8899-aabbccddeeff',
      vectorA: [1, 2, 3],
      vectorB: [1, 0, 1],
    },
    {
      _id: 'r2',
      name: 'Cafe Bell',
      description: 'other',
      scores: [40, 50],
      pieces: 4,
      decimal: -1.25,
    },
  ]);
  s3sim.clearLogs();
  return { client, collection, s3sim };
}
