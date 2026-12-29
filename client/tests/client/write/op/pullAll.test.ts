import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Menu = {
  _id?: string;
  category?: string;
  labels?: unknown[];
  details?: {
    tags?: unknown[];
  };
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient().db(backend).collection<Menu>('pull_all_menus');
  if (backend === 's3') {
    (collection.store as any).s3 = { send: simulator.handleCommand.bind(simulator) };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`$pullAll update compatibility (${backend})`, () => {
    for (const method of ['updateOne', 'updateMany'] as const) {
      it(`${method} removes all exact instances of listed scalar, array, and document values`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'menu-1',
          category: 'lunch',
          labels: [
            'warm',
            'quick',
            'warm',
            ['batch'],
            ['batch'],
            { size: 2, unit: 'cup' },
            { size: 3, unit: 'cup' },
          ],
          details: { tags: ['seasonal', 'fresh', 'seasonal'] },
        });

        const result = await collection[method](
          { category: 'lunch' },
          {
            $pullAll: {
              labels: [
                'warm',
                ['batch'],
                { unit: 'cup', size: 2 },
                { size: 3, unit: 'cup' },
              ],
              'details.tags': ['seasonal'],
            },
          },
        );

        expect(result).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
        expect(await collection.findOne({ _id: 'menu-1' })).toMatchObject({
          labels: ['quick', { size: 2, unit: 'cup' }],
          details: { tags: ['fresh'] },
        });
      });

      it(`${method} rejects non-array operands and non-array targets without changing documents`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'menu-1',
          category: 'lunch',
          labels: ['warm'],
        });

        await expect(collection[method](
          { _id: 'menu-1' },
          { $pullAll: { labels: 'warm' } },
        )).rejects.toMatchObject({ name: 'MongoServerError', code: 2 });
        await expect(collection[method](
          { _id: 'menu-1' },
          { $pullAll: { category: ['lunch'] } },
        )).rejects.toMatchObject({ name: 'MongoServerError', code: 2 });
        expect(await collection.findOne({ _id: 'menu-1' })).toMatchObject({
          category: 'lunch',
          labels: ['warm'],
        });
      });

      it(`${method} treats empty and missing fields as no-ops and supports upsert`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({ _id: 'menu-1', labels: ['warm'] });

        expect(await collection[method](
          { _id: 'menu-1' },
          { $pullAll: {} },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });
        expect(await collection[method](
          { _id: 'menu-1' },
          { $pullAll: { labels: [] } },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });
        expect(await collection[method](
          { _id: 'menu-1' },
          { $pullAll: { missing: ['warm'] } },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });

        const result = await collection[method](
          { _id: 'menu-2', category: 'starter' },
          { $pullAll: { labels: ['warm'] } },
          { upsert: true },
        );
        expect(result).toMatchObject({
          matchedCount: 0,
          modifiedCount: 0,
          upsertedCount: 1,
          upsertedId: 'menu-2',
        });
        expect(await collection.findOne({ _id: 'menu-2' })).toEqual({
          _id: 'menu-2',
          category: 'starter',
        });
      });
    }

    it('maintains indexed array values for updateMany and reports write costs', async () => {
      const { collection, simulator } = collectionFor(backend);
      await collection.createIndex({ labels: 1 });
      await collection.insertMany([
        { _id: 'menu-1', category: 'lunch', labels: ['warm', 'quick', 'warm'] },
        { _id: 'menu-2', category: 'lunch', labels: ['warm', 'fresh'] },
      ]);
      simulator.clearLogs();

      const result = await collection.updateMany(
        { category: 'lunch' },
        { $pullAll: { labels: ['warm'] } },
        { explain: 'executionStats' },
      );

      expect(result).toMatchObject({
        result: { matchedCount: 2, modifiedCount: 2 },
        writeStats: { documentWrites: 2 },
      });
      expect(await collection.find({ labels: 'warm' }).toArray()).toHaveLength(0);
      expect(await collection.find({ labels: 'quick' }).toArray()).toHaveLength(1);
      expect(await collection.find({ labels: 'fresh' }).toArray()).toHaveLength(1);
      if (backend === 's3') {
        expect(simulator.getLogs().some(
          log => log.command === 'putObject' && log.key.includes('/indices/labels_1/'),
        )).toBe(true);
      }
    });
  });
}
