import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import type { SengoCollection } from '../../../src/client/collection';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';

type Garden = {
  _id?: string;
  climate: 'dry' | 'wet';
  beds: number;
};

describe('SengoCollection estimatedDocumentCount', () => {
  let client: SengoClient;
  let collection: SengoCollection<Garden>;

  beforeEach(() => {
    client = new SengoClient();
    collection = client.db('memory').collection<Garden>('gardens');
  });

  afterEach(async () => {
    await client.close();
  });

  it('returns zero for an empty collection', async () => {
    await expect(collection.estimatedDocumentCount()).resolves.toBe(0);
  });

  it('returns the collection estimate after insert, update, and delete operations', async () => {
    await collection.insertMany([
      { _id: 'g1', climate: 'dry', beds: 2 },
      { _id: 'g2', climate: 'wet', beds: 4 },
      { _id: 'g3', climate: 'dry', beds: 6 },
    ]);

    await expect(collection.estimatedDocumentCount()).resolves.toBe(3);

    await collection.updateOne({ _id: 'g1' }, { $set: { beds: 9 } });
    await expect(collection.estimatedDocumentCount()).resolves.toBe(3);

    await collection.deleteOne({ _id: 'g2' });
    await expect(collection.estimatedDocumentCount()).resolves.toBe(2);
  });

  it('accepts count options without treating the object as a query filter', async () => {
    await collection.insertMany([
      { climate: 'dry', beds: 2 },
      { climate: 'wet', beds: 4 },
      { climate: 'dry', beds: 6 },
    ]);

    await expect(collection.estimatedDocumentCount({ maxTimeMS: 5_000 })).resolves.toBe(3);
    await expect(
      collection.estimatedDocumentCount({ climate: 'dry' } as never),
    ).resolves.toBe(3);
  });
});

describe('SengoCollection estimatedDocumentCount S3 optimization', () => {
  let client: SengoClient;
  let collection: SengoCollection<Garden>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Garden>('gardens');
    s3sim.attach(collection);

    await collection.insertMany([
      { _id: 'g1', climate: 'dry', beds: 2 },
      { _id: 'g2', climate: 'wet', beds: 4 },
      { _id: 'g3', climate: 'dry', beds: 6 },
    ]);
    await collection.createIndex({ climate: 1 });

    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('counts collection data without loading documents or index entries', async () => {
    await expect(collection.estimatedDocumentCount()).resolves.toBe(3);

    expect(s3sim.getDocumentAccessLog()).toHaveLength(0);
    expect(s3sim.getIndexAccessLog()).toHaveLength(0);
    expect(s3sim.getCollectionListRequests('gardens')).toHaveLength(1);
  });
});
