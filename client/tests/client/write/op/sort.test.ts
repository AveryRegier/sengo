import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Ranking = {
  _id?: string;
  category?: string;
  entries?: unknown[];
  label?: string;
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient().db(backend).collection<Ranking>('push_sort_rankings');
  if (backend === 's3') {
    (collection.store as any).s3 = { send: simulator.handleCommand.bind(simulator) };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`$push $sort update compatibility (${backend})`, () => {
    for (const method of ['updateOne', 'updateMany'] as const) {
      it(`${method} sorts scalar values in either direction`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'ranking-1',
          category: 'weekly',
          entries: [3, 1],
        });

        await collection[method](
          { category: 'weekly' },
          { $push: { entries: { $each: [2, 0], $sort: 1 } } },
        );
        expect(await collection.findOne({ _id: 'ranking-1' })).toMatchObject({
          entries: [0, 1, 2, 3],
        });

        await collection[method](
          { category: 'weekly' },
          { $push: { entries: { $each: [-1, 4], $sort: -1 } } },
        );
        expect(await collection.findOne({ _id: 'ranking-1' })).toMatchObject({
          entries: [4, 3, 2, 1, 0, -1],
        });
      });

      it(`${method} sorts document values by a field and supports sort-only updates`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'ranking-1',
          category: 'weekly',
          entries: [
            { score: 2, label: 'draft' },
            { label: 'unscored' },
            { score: 5, label: 'featured' },
          ],
        });

        await collection[method](
          { category: 'weekly' },
          {
            $push: {
              entries: {
                $each: [
                  { score: 1, label: 'new' },
                  { score: 4, label: 'reviewed' },
                ],
                $sort: { score: -1 },
              },
            },
          },
        );
        expect(await collection.findOne({ _id: 'ranking-1' })).toMatchObject({
          entries: [
            { score: 5, label: 'featured' },
            { score: 4, label: 'reviewed' },
            { score: 2, label: 'draft' },
            { score: 1, label: 'new' },
            { label: 'unscored' },
          ],
        });

        await collection[method](
          { category: 'weekly' },
          { $push: { entries: { $each: [], $sort: { score: 1 } } } },
        );
        expect(await collection.findOne({ _id: 'ranking-1' })).toMatchObject({
          entries: [
            { label: 'unscored' },
            { score: 1, label: 'new' },
            { score: 2, label: 'draft' },
            { score: 4, label: 'reviewed' },
            { score: 5, label: 'featured' },
          ],
        });
      });

      it(`${method} processes position before sort and slice regardless of modifier order`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'ranking-1',
          entries: [{ score: 4, label: 'existing' }],
        });

        await collection[method](
          { _id: 'ranking-1' },
          {
            $push: {
              entries: {
                $slice: 2,
                $sort: { score: -1 },
                $position: 0,
                $each: [
                  { score: 1, label: 'low' },
                  { score: 3, label: 'middle' },
                  { score: 2, label: 'next' },
                ],
              },
            },
          },
        );

        expect(await collection.findOne({ _id: 'ranking-1' })).toMatchObject({
          entries: [
            { score: 4, label: 'existing' },
            { score: 3, label: 'middle' },
          ],
        });
      });

      it(`${method} pushes sort-shaped objects literally and applies $sort during upsert`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({ _id: 'ranking-1', entries: [2, 1] });

        await collection[method](
          { _id: 'ranking-1' },
          { $push: { entries: { $sort: 1 } } },
        );
        expect(await collection.findOne({ _id: 'ranking-1' })).toMatchObject({
          entries: [2, 1, { $sort: 1 }],
        });

        const result = await collection[method](
          { _id: 'ranking-2', category: 'weekly' },
          { $push: { entries: { $each: [2, 4, 3], $sort: -1, $slice: 2 } } },
          { upsert: true },
        );
        expect(result).toMatchObject({
          matchedCount: 0,
          modifiedCount: 0,
          upsertedCount: 1,
          upsertedId: 'ranking-2',
        });
        expect(await collection.findOne({ _id: 'ranking-2' })).toMatchObject({
          entries: [4, 3],
        });
      });

      it(`${method} rejects invalid sorts and non-array targets without changes`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'ranking-1',
          entries: [2, 1],
          label: 'fixed',
        });

        await expect(collection[method](
          { _id: 'ranking-1' },
          { $push: { entries: { $each: [], $sort: 0 } } },
        )).rejects.toMatchObject({ name: 'MongoServerError', code: 2 });
        await expect(collection[method](
          { _id: 'ranking-1' },
          { $push: { label: { $each: ['changed'], $sort: 1 } } },
        )).rejects.toMatchObject({ name: 'MongoServerError', code: 2 });

        expect(await collection.findOne({ _id: 'ranking-1' })).toEqual({
          _id: 'ranking-1',
          entries: [2, 1],
          label: 'fixed',
        });
      });
    }

    it('maintains indexed array values during updateMany and reports write costs', async () => {
      const { collection, simulator } = collectionFor(backend);
      await collection.createIndex({ entries: 1 });
      await collection.insertMany([
        { _id: 'ranking-1', category: 'weekly', entries: [2, 1] },
        { _id: 'ranking-2', category: 'weekly', entries: [4, 3] },
      ]);
      simulator.clearLogs();

      const result = await collection.updateMany(
        { category: 'weekly' },
        { $push: { entries: { $each: [0], $sort: 1 } } },
        { explain: 'executionStats' },
      );

      expect(result).toMatchObject({
        result: { matchedCount: 2, modifiedCount: 2 },
        writeStats: { documentWrites: 2 },
      });
      if (backend === 's3') {
        expect(simulator.getLogs().some(
          log => log.command === 'putObject' && log.key.includes('/indices/entries_1/'),
        )).toBe(true);
      }
      expect(await collection.find({ entries: 0 }).toArray()).toHaveLength(2);
    });
  });
}
