import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';

type Job = {
  _id?: string;
  queue: string;
  priority?: number;
  attempts?: number;
  secret?: string;
  completed?: boolean;
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient()
    .db(backend)
    .collection<Job>('find_one_and_update_jobs');
  if (backend === 's3') {
    (collection.store as any).s3 = {
      send: simulator.handleCommand.bind(simulator),
    };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`SengoCollection.findOneAndUpdate (${backend})`, () => {
    it('returns the document before the update by default', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertOne({
        _id: 'job-1',
        queue: 'emails',
        priority: 2,
        attempts: 1,
      });

      const result = await collection.findOneAndUpdate(
        { _id: 'job-1' },
        { $inc: { attempts: 1 }, $set: { completed: true } },
      );

      expect(result).toEqual({
        _id: 'job-1',
        queue: 'emails',
        priority: 2,
        attempts: 1,
      });
      expect(await collection.findOne({ _id: 'job-1' })).toEqual({
        _id: 'job-1',
        queue: 'emails',
        priority: 2,
        attempts: 2,
        completed: true,
      });
    });

    it('supports sort, projection, and returning the updated document', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertMany([
        { _id: 'job-1', queue: 'emails', priority: 3, attempts: 1 },
        { _id: 'job-2', queue: 'emails', priority: 1, attempts: 2 },
      ]);

      const result = await collection.findOneAndUpdate(
        { queue: 'emails' },
        { $inc: { attempts: 1 }, $set: { completed: true } },
        {
          sort: { priority: 1 },
          projection: { priority: 1, attempts: 1, completed: 1, _id: 0 },
          returnDocument: 'after',
        },
      );

      expect(result).toEqual({ priority: 1, attempts: 3, completed: true });
      expect(await collection.findOne({ _id: 'job-1' })).toMatchObject({
        attempts: 1,
      });
      expect(await collection.findOne({ _id: 'job-2' })).toEqual({
        _id: 'job-2',
        queue: 'emails',
        priority: 1,
        attempts: 3,
        completed: true,
      });
    });

    it('returns null for no match and inserts only when upsert is enabled', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertOne({ _id: 'job-1', queue: 'emails' });

      await expect(collection.findOneAndUpdate(
        { queue: 'sms' },
        { $set: { priority: 4 } },
      )).resolves.toBeNull();
      expect(await collection.countDocuments({})).toBe(1);

      await expect(collection.findOneAndUpdate(
        { queue: 'sms' },
        { $set: { priority: 4 } },
        { upsert: true },
      )).resolves.toBeNull();
      const inserted = await collection.findOne({ queue: 'sms' });
      expect(inserted).toMatchObject({ queue: 'sms', priority: 4 });

      const after = await collection.findOneAndUpdate(
        { queue: 'push' },
        { $set: { priority: 5 } },
        { upsert: true, returnDocument: 'after' },
      );
      expect(after).toMatchObject({ queue: 'push', priority: 5 });
      expect(after?._id).toBeDefined();
    });

    it('rejects invalid filters, replacement documents, and immutable _id updates', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertOne({
        _id: 'job-1',
        queue: 'emails',
        attempts: 1,
      });

      await expect(collection.findOneAndUpdate(
        null as any,
        { $set: { completed: true } },
      )).rejects.toMatchObject({ name: 'MongoInvalidArgumentError' });
      await expect(collection.findOneAndUpdate(
        { _id: 'job-1' },
        { queue: 'sms' },
      )).rejects.toMatchObject({ name: 'MongoInvalidArgumentError' });
      await expect(collection.findOneAndUpdate(
        { _id: 'job-1' },
        { $set: { _id: 'job-other' } },
      )).rejects.toMatchObject({ name: 'MongoServerError', code: 66 });

      expect(await collection.findOne({ _id: 'job-1' })).toEqual({
        _id: 'job-1',
        queue: 'emails',
        attempts: 1,
      });
    });
  });
}

describe('SengoCollection.findOneAndUpdate S3 index integration', () => {
  it('uses a compound index to read one candidate and reports write cost', async () => {
    const { collection, simulator } = collectionFor('s3');
    await collection.createIndex({ queue: 1, priority: 1 });
    await collection.insertMany([
      { _id: 'job-1', queue: 'emails', priority: 3, attempts: 1 },
      { _id: 'job-2', queue: 'emails', priority: 1, attempts: 2 },
    ]);
    simulator.clearLogs();

    const explain = await collection.findOneAndUpdate(
      { queue: 'emails' },
      { $inc: { attempts: 1 } },
      { sort: { priority: 1 }, returnDocument: 'after', explain: 'executionStats' },
    );

    expect(explain.result).toMatchObject({ _id: 'job-2', attempts: 3 });
    expect(explain.writeStats).toMatchObject({ documentWrites: 1 });
    const operationLogs = simulator.getLogs();
    expect(operationLogs.filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(2);
    expect(await collection.find({ queue: 'emails', priority: 1 }).toArray())
      .toEqual([{ _id: 'job-2', queue: 'emails', priority: 1, attempts: 3 }]);
  });
});
