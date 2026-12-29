import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';

type ExportJob = {
  _id?: string;
  bucket: string;
  priority?: number;
  secret?: string;
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient()
    .db(backend)
    .collection<ExportJob>('find_one_and_delete_jobs');
  if (backend === 's3') {
    (collection.store as any).s3 = {
      send: simulator.handleCommand.bind(simulator),
    };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`SengoCollection.findOneAndDelete (${backend})`, () => {
    it('returns the deleted document and leaves other matches intact', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertMany([
        { _id: 'export-1', bucket: 'nightly', priority: 2, secret: 'one' },
        { _id: 'export-2', bucket: 'nightly', priority: 4, secret: 'two' },
      ]);

      const result = await collection.findOneAndDelete(
        { bucket: 'nightly' },
        { sort: { _id: 1 } },
      );

      expect(result).toEqual({
        _id: 'export-1',
        bucket: 'nightly',
        priority: 2,
        secret: 'one',
      });
      expect(await collection.find({ bucket: 'nightly' }).toArray()).toEqual([
        { _id: 'export-2', bucket: 'nightly', priority: 4, secret: 'two' },
      ]);
    });

    it('supports sort and projection when selecting the deleted document', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertMany([
        { _id: 'export-1', bucket: 'nightly', priority: 3, secret: 'one' },
        { _id: 'export-2', bucket: 'nightly', priority: 1, secret: 'two' },
      ]);

      const result = await collection.findOneAndDelete(
        { bucket: 'nightly' },
        {
          sort: { priority: 1 },
          projection: { bucket: 1, priority: 1, _id: 0 },
        },
      );

      expect(result).toEqual({ bucket: 'nightly', priority: 1 });
      expect(await collection.findOne({ _id: 'export-2' })).toBeNull();
      expect(await collection.findOne({ _id: 'export-1' })).not.toBeNull();
    });

    it('returns null and performs no delete when no document matches', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertOne({
        _id: 'export-1',
        bucket: 'nightly',
        priority: 2,
      });

      await expect(collection.findOneAndDelete(
        { bucket: 'weekly' },
      )).resolves.toBeNull();
      expect(await collection.findOne({ _id: 'export-1' })).toEqual({
        _id: 'export-1',
        bucket: 'nightly',
        priority: 2,
      });
    });

    it('rejects invalid filters without deleting a document', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertOne({ _id: 'export-1', bucket: 'nightly' });

      await expect(collection.findOneAndDelete(
        'nightly' as any,
      )).rejects.toMatchObject({ name: 'MongoInvalidArgumentError' });
      expect(await collection.findOne({ _id: 'export-1' })).toEqual({
        _id: 'export-1',
        bucket: 'nightly',
      });
    });
  });
}

describe('SengoCollection.findOneAndDelete S3 index integration', () => {
  it('uses a compound index to read one candidate and remove its membership', async () => {
    const { collection, simulator } = collectionFor('s3');
    await collection.createIndex({ bucket: 1, priority: 1 });
    await collection.insertMany([
      { _id: 'export-1', bucket: 'nightly', priority: 3 },
      { _id: 'export-2', bucket: 'nightly', priority: 1 },
    ]);
    simulator.clearLogs();

    const explain = await collection.findOneAndDelete(
      { bucket: 'nightly' },
      { sort: { priority: 1 }, explain: 'executionStats' },
    );

    expect(explain.result).toEqual({
      _id: 'export-2',
      bucket: 'nightly',
      priority: 1,
    });
    expect(explain.writeStats).toMatchObject({ documentWrites: 1 });
    const operationLogs = simulator.getLogs();
    expect(operationLogs.filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
    expect(await collection.find({ bucket: 'nightly', priority: 1 }).toArray())
      .toHaveLength(0);
    expect(await collection.find({ bucket: 'nightly', priority: 3 }).toArray())
      .toEqual([{ _id: 'export-1', bucket: 'nightly', priority: 3 }]);
  });
});
