import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id?: string;
  cuisine?: string;
  ratings?: number[];
  tags?: string[];
  steps?: Array<{
    kind: string;
    minutes: number;
    done: boolean;
  }>;
  batches?: Array<{
    flavor: string;
    stock: number;
    packed: boolean;
  }>;
  groups?: Array<{
    type: string;
    prices: number[];
  }>;
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient().db(backend).collection<Recipe>('positional_recipes');
  if (backend === 's3') {
    (collection.store as any).s3 = { send: simulator.handleCommand.bind(simulator) };
  }
  return { collection, simulator };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`positional array updates (${backend})`, () => {
    for (const method of ['updateOne', 'updateMany'] as const) {
      it(`${method} uses $ for the first query-selected array element`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          ratings: [3, 5, 5],
          steps: [
            { kind: 'chop', minutes: 8, done: false },
            { kind: 'simmer', minutes: 20, done: false },
            { kind: 'simmer', minutes: 30, done: false },
          ],
        });

        await expect(collection[method](
          { _id: 'recipe-1', ratings: 5 },
          { $set: { 'ratings.$': 4 } },
        )).resolves.toMatchObject({ matchedCount: 1, modifiedCount: 1 });

        await collection[method](
          {
            _id: 'recipe-1',
            steps: { $elemMatch: { kind: 'simmer', minutes: { $gte: 20 } } },
          },
          { $set: { 'steps.$.done': true } },
        );

        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
          ratings: [3, 4, 5],
          steps: [
            { kind: 'chop', minutes: 8, done: false },
            { kind: 'simmer', minutes: 20, done: true },
            { kind: 'simmer', minutes: 30, done: false },
          ],
        });
      });

      it(`${method} uses $[] for every scalar and embedded array element`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          tags: ['new', 'fresh'],
          steps: [
            { kind: 'chop', minutes: 8, done: false },
            { kind: 'heat', minutes: 12, done: false },
          ],
        });

        const result = await collection[method](
          { _id: 'recipe-1' },
          {
            $set: { 'tags.$[]': 'updated' },
            $inc: { 'steps.$[].minutes': 2 },
          },
        );

        expect(result).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
          tags: ['updated', 'updated'],
          steps: [
            { kind: 'chop', minutes: 10, done: false },
            { kind: 'heat', minutes: 14, done: false },
          ],
        });

        await collection.insertOne({ _id: 'recipe-2', tags: [], steps: [] });
        await expect(collection[method](
          { _id: 'recipe-2' },
          { $set: { 'tags.$[]': 'unused' }, $inc: { 'steps.$[].minutes': 2 } },
        )).resolves.toMatchObject({ matchedCount: 1, modifiedCount: 0 });
      });

      it(`${method} uses $[identifier] with arrayFilters for matching elements only`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          ratings: [4, 8, 10],
          batches: [
            { flavor: 'sweet', stock: 2, packed: false },
            { flavor: 'savory', stock: 8, packed: false },
            { flavor: 'sweet', stock: 6, packed: false },
          ],
        });

        const result = await collection[method](
          { _id: 'recipe-1' },
          {
            $inc: { 'ratings.$[rating]': 1 },
            $set: { 'batches.$[batch].packed': true },
          },
          {
            arrayFilters: [
              { rating: { $gte: 8 } },
              { 'batch.flavor': 'sweet', 'batch.stock': { $gt: 5 } },
            ],
          },
        );

        expect(result).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
          ratings: [4, 9, 11],
          batches: [
            { flavor: 'sweet', stock: 2, packed: false },
            { flavor: 'savory', stock: 8, packed: false },
            { flavor: 'sweet', stock: 6, packed: true },
          ],
        });
      });

      it(`${method} reports a matched document when no array element satisfies arrayFilters`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({ _id: 'recipe-1', ratings: [1, 4] });

        await expect(collection[method](
          { _id: 'recipe-1' },
          { $set: { 'ratings.$[rating]': 9 } },
          { arrayFilters: [{ rating: { $gte: 8 } }] },
        )).resolves.toMatchObject({ matchedCount: 1, modifiedCount: 0 });
        expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
          ratings: [1, 4],
        });
      });
    }

    it('combines filtered and all positional operators across nested arrays', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertOne({
        _id: 'menu-1',
        groups: [
          { type: 'main', prices: [4, 12, 15] },
          { type: 'side', prices: [8, 20] },
        ],
      });

      await collection.updateOne(
        { _id: 'menu-1' },
        { $inc: { 'groups.$[group].prices.$[price]': 2 } },
        {
          arrayFilters: [
            { 'group.type': 'main' },
            { price: { $gte: 10 } },
          ],
        },
      );
      await collection.updateOne(
        { _id: 'menu-1' },
        { $inc: { 'groups.$[].prices.$[price]': 1 } },
        { arrayFilters: [{ price: { $gte: 20 } }] },
      );

      expect(await collection.findOne({ _id: 'menu-1' })).toMatchObject({
        groups: [
          { type: 'main', prices: [4, 14, 17] },
          { type: 'side', prices: [8, 21] },
        ],
      });
    });

    it('rejects invalid array update paths and arrayFilters without changing documents', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertOne({ _id: 'recipe-1', ratings: [2, 8] });

      await expect(collection.updateOne(
        { _id: 'recipe-1' },
        { $set: { 'missing.$[]': true } as any },
      )).rejects.toMatchObject({ name: 'MongoServerError', code: 2 });

      await expect(collection.updateOne(
        { _id: 'recipe-1' },
        { $set: { 'ratings.$[rating]': 9 } },
        { arrayFilters: [] },
      )).rejects.toMatchObject({ name: 'MongoServerError', code: 2 });

      await expect(collection.updateOne(
        { _id: 'recipe-1' },
        { $set: { 'ratings.$[rating]': 9 } },
        { arrayFilters: [{ rating: 8 }, { unused: 1 }] },
      )).rejects.toMatchObject({ name: 'MongoServerError', code: 9 });

      await expect(collection.updateOne(
        { _id: 'recipe-1' },
        { $set: { 'ratings.$[Rating]': 9 } },
        { arrayFilters: [{ Rating: 8 }] },
      )).rejects.toMatchObject({ name: 'MongoServerError', code: 2 });

      await expect(collection.updateOne(
        { _id: 'missing', ratings: 2 },
        { $set: { 'ratings.$': 9 } },
        { upsert: true },
      )).rejects.toMatchObject({ name: 'MongoServerError', code: 2 });

      await expect(collection.updateOne(
        { _id: 'recipe-1', ratings: { $ne: 99 } },
        { $set: { 'ratings.$': 9 } },
      )).rejects.toMatchObject({ name: 'MongoServerError', code: 2 });

      expect(await collection.findOne({ _id: 'recipe-1' })).toMatchObject({
        ratings: [2, 8],
      });
    });

    it('passes arrayFilters through findOneAndUpdate and bulkWrite', async () => {
      const { collection } = collectionFor(backend);
      await collection.insertMany([
        { _id: 'recipe-1', cuisine: 'Italian', ratings: [4, 8] },
        { _id: 'recipe-2', cuisine: 'Italian', ratings: [5, 9] },
      ]);

      const updated = await collection.findOneAndUpdate(
        { _id: 'recipe-1' },
        { $inc: { 'ratings.$[rating]': 1 } },
        {
          arrayFilters: [{ rating: { $gte: 8 } }],
          returnDocument: 'after',
        },
      );
      expect(updated).toMatchObject({ ratings: [4, 9] });

      const result = await collection.bulkWrite([
        {
          updateMany: {
            filter: { cuisine: 'Italian' },
            update: { $set: { 'ratings.$[rating]': 10 } },
            arrayFilters: [{ rating: { $gte: 9 } }],
          },
        },
      ]);

      expect(result).toMatchObject({ matchedCount: 2, modifiedCount: 2 });
      expect(await collection.find({}).sort({ _id: 1 }).toArray()).toMatchObject([
        { _id: 'recipe-1', ratings: [4, 10] },
        { _id: 'recipe-2', ratings: [5, 10] },
      ]);
    });
  });
}

describe('S3 positional array update indexing', () => {
  it('maintains multikey index entries while loading one target document', async () => {
    const { collection, simulator } = collectionFor('s3');
    await collection.createIndex({ ratings: 1 });
    await collection.insertOne({
      _id: 'recipe-1',
      cuisine: 'Italian',
      ratings: [4, 8, 10],
    });
    simulator.clearLogs();

    await collection.updateOne(
      { _id: 'recipe-1' },
      { $inc: { 'ratings.$[rating]': 1 } },
      { arrayFilters: [{ rating: { $gte: 8 } }] },
    );

    const operationLogs = simulator.getLogs();
    expect(operationLogs.filter(
      log => log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
    expect(operationLogs.some(
      log => log.command === 'putObject' && log.key.includes('/indices/ratings_1/'),
    )).toBe(true);

    expect(await collection.find({ ratings: 8 }).toArray()).toHaveLength(0);
    expect(await collection.find({ ratings: 9 }).toArray()).toHaveLength(1);
    expect(await collection.find({ ratings: 11 }).toArray()).toHaveLength(1);
  });
});
