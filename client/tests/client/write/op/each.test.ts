import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Project = {
  _id?: string;
  category?: string;
  steps?: unknown[];
  details?: {
    notes?: unknown[];
  };
  title?: string;
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient().db(backend).collection<Project>('push_each_projects');
  if (backend === 's3') {
    (collection.store as any).s3 = { send: simulator.handleCommand.bind(simulator) };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`$push $each update compatibility (${backend})`, () => {
    for (const method of ['updateOne', 'updateMany'] as const) {
      it(`${method} appends every value in order without flattening arrays`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'project-1',
          category: 'release',
          steps: ['plan'],
        });

        const result = await collection[method](
          { category: 'release' },
          {
            $push: {
              steps: { $each: ['build', ['review', 'ship'], { owner: 'team' }, 'build'] },
              'details.notes': { $each: [] },
            },
          },
        );

        expect(result).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
        expect(await collection.findOne({ _id: 'project-1' })).toEqual({
          _id: 'project-1',
          category: 'release',
          steps: ['plan', 'build', ['review', 'ship'], { owner: 'team' }, 'build'],
          details: { notes: [] },
        });
      });

      it(`${method} treats empty $each as a no-op and applies $each during upsert`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({ _id: 'project-1', steps: ['plan'] });

        expect(await collection[method](
          { _id: 'project-1' },
          { $push: { steps: { $each: [] } } },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });

        const result = await collection[method](
          { _id: 'project-2', category: 'release' },
          { $push: { steps: { $each: ['draft', 'review'] } } },
          { upsert: true },
        );
        expect(result).toMatchObject({
          matchedCount: 0,
          modifiedCount: 0,
          upsertedCount: 1,
          upsertedId: 'project-2',
        });
        expect(await collection.findOne({ _id: 'project-2' })).toEqual({
          _id: 'project-2',
          category: 'release',
          steps: ['draft', 'review'],
        });
      });

      it(`${method} rejects non-array $each values and non-array targets without changes`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'project-1',
          steps: ['plan'],
          title: 'fixed',
        });

        await expect(collection[method](
          { _id: 'project-1' },
          { $push: { steps: { $each: 'review' } } },
        )).rejects.toMatchObject({ name: 'MongoServerError', code: 2 });
        await expect(collection[method](
          { _id: 'project-1' },
          { $push: { title: { $each: ['changed'] } } },
        )).rejects.toMatchObject({ name: 'MongoServerError', code: 2 });

        expect(await collection.findOne({ _id: 'project-1' })).toEqual({
          _id: 'project-1',
          steps: ['plan'],
          title: 'fixed',
        });
      });
    }

    it('maintains indexed array values during updateMany and reports write costs', async () => {
      const { collection, simulator } = collectionFor(backend);
      await collection.createIndex({ steps: 1 });
      await collection.insertMany([
        { _id: 'project-1', category: 'release', steps: ['plan'] },
        { _id: 'project-2', category: 'release', steps: ['plan', 'build'] },
      ]);
      simulator.clearLogs();

      const result = await collection.updateMany(
        { category: 'release' },
        { $push: { steps: { $each: ['review', 'ship'] } } },
        { explain: 'executionStats' },
      );

      expect(result).toMatchObject({
        result: { matchedCount: 2, modifiedCount: 2 },
        writeStats: { documentWrites: 2 },
      });
      if (backend === 's3') {
        expect(simulator.getLogs().some(
          log => log.command === 'putObject' && log.key.includes('/indices/steps_1/'),
        )).toBe(true);
      }
      expect(await collection.find({ steps: 'review' }).toArray()).toHaveLength(2);
      expect(await collection.find({ steps: 'ship' }).toArray()).toHaveLength(2);
    });
  });
}
