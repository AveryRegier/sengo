import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

export type Release = {
  _id: string;
  channel: string;
  rank: number;
  occurredAt?: Date | null;
  nextAt?: Date | null;
  displayDate?: string | null;
  epochMs?: number;
  releaseYear?: number;
  releaseMonth?: number;
  releaseDay?: number;
};

export type DateFixture = {
  client: SengoClient;
  collection: SengoCollection<Release>;
  s3sim: S3BucketSimulator;
};

export async function createDateFixture(): Promise<DateFixture> {
  const s3sim = new S3BucketSimulator();
  const client = new SengoClient();
  const collection = client.db('s3').collection<Release>('date-releases');
  (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

  await collection.insertMany([
    {
      _id: 'release-leap',
      channel: 'stable',
      rank: 4,
      occurredAt: new Date('2024-02-29T23:45:12.345Z'),
      nextAt: new Date('2024-03-02T00:00:00.000Z'),
      displayDate: '29/02/2024 23:45:12',
      epochMs: 1709250312345,
      releaseYear: 2024,
      releaseMonth: 2,
      releaseDay: 29,
    },
    {
      _id: 'release-boundary',
      channel: 'stable',
      rank: 3,
      occurredAt: new Date('2021-01-03T23:05:06.007Z'),
      nextAt: new Date('2021-01-04T00:00:00.000Z'),
      displayDate: '03/01/2021 23:05:06',
      epochMs: 1609715106007,
      releaseYear: 2021,
      releaseMonth: 1,
      releaseDay: 3,
    },
    {
      _id: 'release-dst',
      channel: 'stable',
      rank: 2,
      occurredAt: new Date('2021-03-13T15:00:00.000Z'),
      nextAt: new Date('2021-03-14T14:00:00.000Z'),
      displayDate: '13/03/2021 15:00:00',
      epochMs: 1615647600000,
      releaseYear: 2021,
      releaseMonth: 3,
      releaseDay: 13,
    },
    {
      _id: 'release-null',
      channel: 'stable',
      rank: 1,
      occurredAt: null,
      nextAt: null,
      displayDate: null,
    },
  ]);
  s3sim.clearLogs();
  return { client, collection, s3sim };
}

