import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';

type Draft = {
  _id?: string;
  stage: string;
  rank?: number;
  obsolete?: boolean;
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient()
    .db(backend)
    .collection<Draft>('find_one_and_replace_drafts');
  if (backend === 's3') {
    (collection.store as any).s3 = {
      send: simulator.handleCommand.bind(simulator),
    };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`SengoCollection.findOneAndReplace (${backend})`, () => {
    it('returns the original document while preserving _id and removing omitted fields', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertOne({
        _id: 'draft-1',
        stage: 'review',
        rank: 2,
        obsolete: true,
      });

      const result = await collection.findOneAndReplace(
        { _id: 'draft-1' },
        { stage: 'published', rank: 8 },
      );

      expect(result).toEqual({
        _id: 'draft-1',
        stage: 'review',
        rank: 2,
        obsolete: true,
      });
      expect(await collection.findOne({ _id: 'draft-1' })).toEqual({
        _id: 'draft-1',
        stage: 'published',
        rank: 8,
      });
    });

    it('supports sort, projection, and returning the replacement', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertMany([
        { _id: 'draft-1', stage: 'review', rank: 3, obsolete: true },
        { _id: 'draft-2', stage: 'review', rank: 1, obsolete: true },
      ]);

      const result = await collection.findOneAndReplace(
        { stage: 'review' },
        { stage: 'published', rank: 7 },
        {
          sort: { rank: 1 },
          projection: { stage: 1, rank: 1, _id: 0 },
          returnDocument: 'after',
        },
      );

      expect(result).toEqual({ stage: 'published', rank: 7 });
      expect(await collection.findOne({ _id: 'draft-1' })).toEqual({
        _id: 'draft-1',
        stage: 'review',
        rank: 3,
        obsolete: true,
      });
      expect(await collection.findOne({ _id: 'draft-2' })).toEqual({
        _id: 'draft-2',
        stage: 'published',
        rank: 7,
      });
    });

    it('returns null for no match and supports upsert return modes', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertOne({ _id: 'draft-1', stage: 'review' });

      await expect(collection.findOneAndReplace(
        { stage: 'missing' },
        { stage: 'archived' },
      )).resolves.toBeNull();
      expect(await collection.countDocuments({})).toBe(1);

      await expect(collection.findOneAndReplace(
        { _id: 'draft-before' },
        { stage: 'queued' },
        { upsert: true },
      )).resolves.toBeNull();
      expect(await collection.findOne({ _id: 'draft-before' })).toEqual({
        _id: 'draft-before',
        stage: 'queued',
      });

      const after = await collection.findOneAndReplace(
        { _id: 'draft-after' },
        { stage: 'queued' },
        { upsert: true, returnDocument: 'after' },
      );
      expect(after).toEqual({ _id: 'draft-after', stage: 'queued' });
    });

    it('rejects invalid filters, update operators, and immutable _id changes', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertOne({ _id: 'draft-1', stage: 'review' });

      await expect(collection.findOneAndReplace(
        'review' as any,
        { stage: 'published' },
      )).rejects.toMatchObject({ name: 'MongoInvalidArgumentError' });
      await expect(collection.findOneAndReplace(
        { _id: 'draft-1' },
        { $set: { stage: 'published' } },
      )).rejects.toMatchObject({ name: 'MongoInvalidArgumentError' });
      await expect(collection.findOneAndReplace(
        { _id: 'draft-1' },
        { _id: 'draft-other', stage: 'published' },
      )).rejects.toMatchObject({ name: 'MongoServerError', code: 66 });

      expect(await collection.findOne({ _id: 'draft-1' })).toEqual({
        _id: 'draft-1',
        stage: 'review',
      });
    });
  });
}

describe('SengoCollection.findOneAndReplace S3 index integration', () => {
  it('uses a compound index to read one candidate and maintains index membership', async () => {
    const { collection, simulator } = collectionFor('s3');
    await collection.createIndex({ stage: 1, rank: 1 });
    await collection.insertMany([
      { _id: 'draft-1', stage: 'review', rank: 3 },
      { _id: 'draft-2', stage: 'review', rank: 1 },
    ]);
    simulator.clearLogs();

    const explain = await collection.findOneAndReplace(
      { stage: 'review' },
      { stage: 'published', rank: 7 },
      { sort: { rank: 1 }, returnDocument: 'after', explain: 'executionStats' },
    );

    expect(explain.result).toEqual({
      _id: 'draft-2',
      stage: 'published',
      rank: 7,
    });
    expect(explain.writeStats).toMatchObject({ documentWrites: 1 });
    const operationLogs = simulator.getLogs();
    expect(operationLogs.filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(2);
    expect(await collection.find({ stage: 'review', rank: 1 }).toArray()).toHaveLength(0);
    expect(await collection.find({ stage: 'published', rank: 7 }).toArray()).toEqual([
      { _id: 'draft-2', stage: 'published', rank: 7 },
    ]);
  });
});
