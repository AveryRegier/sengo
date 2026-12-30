import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

export type Order = {
  lane: string;
  amount: number;
  score?: unknown;
  divisor: number;
};

export type ConditionalFixture = {
  client: SengoClient;
  collection: SengoCollection<Order>;
  s3sim: S3BucketSimulator;
};

export async function createConditionalFixture(): Promise<ConditionalFixture> {
  const s3sim = new S3BucketSimulator();
  const client = new SengoClient();
  const collection = client.db('s3').collection<Order>('conditional-orders');
  (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

  await collection.insertMany([
    { _id: 'a', lane: 'north', amount: 12, score: 0, divisor: 0 },
    { _id: 'b', lane: 'north', amount: 4, score: null, divisor: 0 },
    { _id: 'c', lane: 'south', amount: 7, divisor: 0 },
    { _id: 'd', lane: 'west', amount: 2, score: false, divisor: 0 },
    { _id: 'e', lane: 'east', amount: 9, score: '', divisor: 0 },
    { _id: 'f', lane: 'east', amount: 1, score: [], divisor: 0 },
  ]);
  s3sim.clearLogs();

  return { client, collection, s3sim };
}
