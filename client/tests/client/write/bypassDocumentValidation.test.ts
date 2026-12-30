import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import type { SengoCollection } from '../../../src/client/collection';
import { MongoNotImplementedError } from '../../../src/errors';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';

type Record = {
  _id?: string;
  kind: string;
  amount: number;
};

describe('bypassDocumentValidation write option', () => {
  let client: SengoClient;
  let collection: SengoCollection<Record>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    client = new SengoClient();
    s3sim = new S3BucketSimulator();
    collection = client.db('s3').collection<Record>('validated-records');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    await collection.insertOne({ _id: 'record-1', kind: 'invoice', amount: 10 });
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('rejects bypassDocumentValidation: true before each supported write', async () => {
    const bypass = { bypassDocumentValidation: true } as any;
    const operations = [
      () => collection.insertOne(
        { _id: 'record-2', kind: 'receipt', amount: 20 },
        bypass,
      ),
      () => collection.insertMany([
        { _id: 'record-2', kind: 'receipt', amount: 20 },
      ], bypass),
      () => collection.updateOne(
        { _id: 'record-1' },
        { $set: { amount: 11 } },
        bypass,
      ),
      () => collection.updateMany(
        { kind: 'invoice' },
        { $set: { amount: 11 } },
        bypass,
      ),
      () => collection.replaceOne(
        { _id: 'record-1' },
        { kind: 'invoice', amount: 11 },
        bypass,
      ),
      () => collection.findOneAndUpdate(
        { _id: 'record-1' },
        { $set: { amount: 11 } },
        bypass,
      ),
      () => collection.findOneAndReplace(
        { _id: 'record-1' },
        { kind: 'invoice', amount: 11 },
        bypass,
      ),
      () => collection.bulkWrite([{
        insertOne: {
          document: { _id: 'record-2', kind: 'receipt', amount: 20 },
        },
      }], bypass),
    ];

    for (const operation of operations) {
      const result = operation();
      await expect(result).rejects.toBeInstanceOf(MongoNotImplementedError);
      await expect(result).rejects.toThrow('bypassDocumentValidation');
    }

    expect(s3sim.getLogs().filter(log => log.command === 'putObject')).toHaveLength(0);
  });

  it('rejects bypassDocumentValidation: false because validation is unsupported', async () => {
    const operation = collection.updateOne(
      { _id: 'record-1' },
      { $set: { amount: 12 } },
      { bypassDocumentValidation: false } as any,
    );

    await expect(operation).rejects.toBeInstanceOf(MongoNotImplementedError);
    await expect(operation).rejects.toThrow('bypassDocumentValidation');
    expect(await collection.findOne({ _id: 'record-1' })).toEqual({
      _id: 'record-1',
      kind: 'invoice',
      amount: 10,
    });
  });

  it('reports an explain result instead of throwing for bypassDocumentValidation', async () => {
    const result = await collection.updateOne(
      { _id: 'record-1' },
      { $set: { amount: 13 } },
      { bypassDocumentValidation: true, explain: 'executionStats' } as any,
    );

    expect(result).toMatchObject({
      ok: 1,
      result: {
        acknowledged: true,
        matchedCount: 1,
        modifiedCount: 1,
      },
    });
  });
});
