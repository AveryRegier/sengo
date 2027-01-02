import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

export type Batch = {
  _id: string;
  category: string;
  score: number;
  bonus: number;
  divisor: number;
  optional?: number | null;
  scheduledAt?: Date;
  nextAt?: Date;
};

export type ArithmeticFixture = {
  client: SengoClient;
  collection: SengoCollection<Batch>;
  s3sim: S3BucketSimulator;
};

export async function createArithmeticFixture(): Promise<ArithmeticFixture> {
  const s3sim = new S3BucketSimulator();
  const client = new SengoClient();
  const collection = client.db('s3').collection<Batch>('arithmetic-batches');
  s3sim.attach(collection);

  await collection.insertMany([
    {
      _id: 'batch-a',
      category: 'dinner',
      score: 12,
      bonus: 2,
      divisor: 3,
      optional: null,
      scheduledAt: new Date('2026-01-01T00:00:00.000Z'),
      nextAt: new Date('2026-01-02T00:00:00.000Z'),
    },
    {
      _id: 'batch-b',
      category: 'dinner',
      score: 15,
      bonus: 5,
      divisor: 4,
      scheduledAt: new Date('2026-01-02T00:00:00.000Z'),
      nextAt: new Date('2026-01-03T00:00:00.000Z'),
    },
    {
      _id: 'batch-c',
      category: 'dinner',
      score: 3.5,
      bonus: -1.5,
      divisor: -2,
    },
  ]);

  s3sim.clearLogs();
  return { client, collection, s3sim };
}
