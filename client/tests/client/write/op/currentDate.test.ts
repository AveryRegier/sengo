import { Timestamp } from 'bson';
import { describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id?: string;
  category?: string;
  updatedAt?: Date;
  booleanDate?: Date;
  invalid?: unknown;
  stamp?: Timestamp;
  details?: {
    createdAt?: Date;
  };
};

function collectionFor(backend: 'memory' | 's3') {
  const simulator = new S3BucketSimulator();
  const collection = new SengoClient().db(backend).collection<Recipe>('current_date_recipes');
  if (backend === 's3') {
    (collection.store as any).s3 = { send: simulator.handleCommand.bind(simulator) };
  }
  return { collection, simulator };
}

function expectCurrentDate(value: unknown, before: number, after: number): Date {
  expect(value).toBeInstanceOf(Date);
  const date = value as Date;
  expect(date.getTime()).toBeGreaterThanOrEqual(before);
  expect(date.getTime()).toBeLessThanOrEqual(after);
  return date;
}

for (const backend of ['memory', 's3'] as const) {
  describe(`$currentDate update compatibility (${backend})`, () => {
    for (const method of ['updateOne', 'updateMany'] as const) {
      it(`${method} sets Date and Timestamp fields with boolean and explicit type forms`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          category: 'soup',
          updatedAt: new Date('2000-01-01T00:00:00.000Z'),
          details: {},
        });
        const before = Date.now();

        const result = await collection[method](
          { category: 'soup' },
          {
            $currentDate: {
              updatedAt: true,
              booleanDate: false,
              'details.createdAt': { $type: 'date' },
              stamp: { $type: 'timestamp' },
            },
          },
        );

        const after = Date.now();
        expect(result).toMatchObject({ matchedCount: 1, modifiedCount: 1 });
        const recipe = await collection.findOne({ _id: 'recipe-1' });
        const updatedAt = expectCurrentDate(recipe?.updatedAt, before, after);
        expect(expectCurrentDate(recipe?.booleanDate, before, after).getTime())
          .toBe(updatedAt.getTime());
        expect(expectCurrentDate(recipe?.details?.createdAt, before, after).getTime())
          .toBe(updatedAt.getTime());
        expect(recipe?.stamp).toBeInstanceOf(Timestamp);
      });

      it(`${method} rejects invalid type specifications without changing the document`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          updatedAt: new Date('2000-01-01T00:00:00.000Z'),
        });

        const invalidSpecifications = [
          1,
          null,
          'date',
          { $type: 'DATE' },
          { $type: 'other' },
          { $type: 'date', extra: 1 },
        ];
        for (const invalid of invalidSpecifications) {
          await expect(collection[method](
            { _id: 'recipe-1' },
            { $currentDate: { updatedAt: invalid } },
          )).rejects.toMatchObject({ name: 'MongoServerError', code: 2 });
        }
        await expect(collection[method](
          { _id: 'recipe-1' },
          {
            $currentDate: {
              updatedAt: true,
              invalid: { $type: 'other' },
            },
          },
        )).rejects.toMatchObject({ name: 'MongoServerError', code: 2 });

        expect((await collection.findOne({ _id: 'recipe-1' }))?.updatedAt)
          .toEqual(new Date('2000-01-01T00:00:00.000Z'));
      });

      it(`${method} creates Date and Timestamp fields during upsert`, async () => {
        const { collection } = collectionFor(backend);
        const before = Date.now();

        const result = await collection[method](
          { _id: 'recipe-1', category: 'soup' },
          {
            $currentDate: {
              updatedAt: true,
              stamp: { $type: 'timestamp' },
            },
          },
          { upsert: true },
        );

        const after = Date.now();
        expect(result).toMatchObject({
          matchedCount: 0,
          modifiedCount: 0,
          upsertedCount: 1,
          upsertedId: 'recipe-1',
        });
        const recipe = await collection.findOne({ _id: 'recipe-1' });
        expectCurrentDate(recipe?.updatedAt, before, after);
        expect(recipe?.stamp).toBeInstanceOf(Timestamp);
      });

      it(`${method} treats empty operands as no-ops and returns zero counts for no matches`, async () => {
        const { collection } = collectionFor(backend);
        await collection.insertOne({
          _id: 'recipe-1',
          updatedAt: new Date('2000-01-01T00:00:00.000Z'),
        });

        expect(await collection[method](
          { _id: 'recipe-1' },
          { $currentDate: {} },
        )).toMatchObject({ matchedCount: 1, modifiedCount: 0 });
        expect(await collection[method](
          { category: 'missing' },
          { $currentDate: { updatedAt: true } },
        )).toMatchObject({
          matchedCount: 0,
          modifiedCount: 0,
          upsertedCount: 0,
          upsertedId: null,
        });
        expect((await collection.findOne({ _id: 'recipe-1' }))?.updatedAt)
          .toEqual(new Date('2000-01-01T00:00:00.000Z'));
      });
    }

    it('uses one Date for updateMany and maintains indexed Date values', async () => {
      const { collection, simulator } = collectionFor(backend);
      await collection.createIndex({ updatedAt: 1 });
      await collection.insertMany([
        { _id: 'recipe-1', category: 'soup' },
        { _id: 'recipe-2', category: 'soup' },
        { _id: 'recipe-3', category: 'salad' },
      ]);
      simulator.clearLogs();

      const result = await collection.updateMany(
        { category: 'soup' },
        { $currentDate: { updatedAt: true } },
        { explain: 'executionStats' },
      );

      expect(result).toMatchObject({
        result: { matchedCount: 2, modifiedCount: 2 },
        writeStats: { documentWrites: 2 },
      });
      const first = await collection.findOne({ _id: 'recipe-1' });
      const second = await collection.findOne({ _id: 'recipe-2' });
      expect(first?.updatedAt).toBeInstanceOf(Date);
      expect(second?.updatedAt?.getTime()).toBe(first?.updatedAt?.getTime());
      expect((await collection.findOne({ _id: 'recipe-3' }))?.updatedAt)
        .toBeUndefined();

      simulator.clearLogs();
      expect(await collection.find({ updatedAt: first?.updatedAt }).toArray())
        .toHaveLength(2);
      if (backend === 's3') {
        const logs = simulator.getLogs();
        expect(logs.filter(
          log => log.command === 'getObject' && log.key.includes('/data/'),
        )).toHaveLength(2);
        expect(logs.some(
          log => log.command === 'getObject' && log.key.includes('/indices/updatedAt_1/'),
        )).toBe(true);
      }
    });
  });
}
