import { SengoClient } from '../../../../src/client/client';
import type { SengoCollection } from '../../../../src/client/collection';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

export type Shipment = {
  lane: string;
  weight?: number | string | null | Array<number | null>;
  urgent: boolean;
};

export type BooleanFixture = {
  client: SengoClient;
  collection: SengoCollection<Shipment>;
  s3sim: S3BucketSimulator;
};

export async function createBooleanFixture(): Promise<BooleanFixture> {
  const s3sim = new S3BucketSimulator();
  const client = new SengoClient();
  const collection = client.db('s3').collection<Shipment>('shipments');
  (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

  await collection.insertMany([
    { _id: 'a', lane: 'north', weight: 3, urgent: true },
    { _id: 'b', lane: 'north', weight: 5, urgent: false },
    { _id: 'c', lane: 'south', weight: 7, urgent: true },
    { _id: 'd', lane: 'north', weight: 9, urgent: false },
    { _id: 'e', lane: 'south', urgent: true },
    { _id: 'f', lane: 'north', weight: '6', urgent: true },
    { _id: 'g', lane: 'north', weight: [4, 8], urgent: true },
    { _id: 'h', lane: 'north', weight: null, urgent: true },
    { _id: 'i', lane: 'north', weight: [null, 3], urgent: false },
  ]);
  s3sim.clearLogs();

  return { client, collection, s3sim };
}
