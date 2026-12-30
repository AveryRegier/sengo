import { Timestamp } from 'bson';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import type { SengoCollection } from '../../../../src/client/collection';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type ReleaseDocument = {
  _id: string;
  group?: string;
  release?: {
    lane?: string;
    sequence?: number;
    targets?: { priority: number }[];
  };
  value?: unknown;
};

function createFixture(backend: 'memory' | 's3') {
  const client = new SengoClient();
  const s3sim = new S3BucketSimulator();
  const collection = client.db(backend).collection<ReleaseDocument>('sort-releases');
  if (backend === 's3') {
    (collection.store as any).s3 = {
      send: s3sim.handleCommand.bind(s3sim),
    };
  }
  return { client, collection, s3sim };
}

for (const backend of ['memory', 's3'] as const) {
  describe(`find sort compatibility (${backend})`, () => {
    let client: SengoClient;
    let collection: SengoCollection<ReleaseDocument>;
    let s3sim: S3BucketSimulator;

    beforeEach(() => {
      ({ client, collection, s3sim } = createFixture(backend));
    });

    afterEach(async () => {
      await client.close();
    });

    it('continues to sort top-level numeric fields', async () => {
      await collection.insertMany([
        { _id: 'third', value: 3 },
        { _id: 'first', value: 1 },
        { _id: 'second', value: 2 },
      ]);

      const result = await collection.find({}, {
        sort: { value: 1 },
      }).toArray();

      expect(result.map(document => document._id))
        .toEqual(['first', 'second', 'third']);
    });

    it('sorts nested fields by dotted paths in either direction', async () => {
      await collection.insertMany([
        { _id: 'high', release: { sequence: 9, lane: 'stable' } },
        { _id: 'low', release: { sequence: 1, lane: 'stable' } },
        { _id: 'middle', release: { sequence: 4, lane: 'stable' } },
        { _id: 'missing', release: { lane: 'preview' } },
      ]);

      const ascending = await collection.find({})
        .sort({ 'release.sequence': 1, _id: 1 })
        .toArray();
      const descending = await collection.find({}, {
        sort: { 'release.sequence': -1, _id: 1 },
      }).toArray();

      expect(ascending.map(document => document._id))
        .toEqual(['missing', 'low', 'middle', 'high']);
      expect(descending.map(document => document._id))
        .toEqual(['high', 'middle', 'low', 'missing']);
    });

    it('uses BSON ordering for mixed values and array extrema', async () => {
      await collection.insertMany([
        { _id: 'timestamp', value: new Timestamp({ t: 1, i: 1 }) },
        { _id: 'date', value: new Date('2025-01-01T00:00:00Z') },
        { _id: 'boolean', value: false },
        { _id: 'array-high', value: [2] },
        { _id: 'array-low', value: [3, 1] },
        { _id: 'object-high', value: { a: 2 } },
        { _id: 'object-low', value: { a: 1 } },
        { _id: 'string', value: '2' },
        { _id: 'number', value: 5 },
        { _id: 'null', value: null },
        { _id: 'missing' },
        { _id: 'empty-array', value: [] },
      ]);

      const ascending = await collection.find({}, {
        sort: { value: 1, _id: 1 },
      }).toArray();
      const descending = await collection.find({}, {
        sort: { value: -1, _id: 1 },
      }).toArray();

      expect(ascending.map(document => document._id)).toEqual([
        'empty-array',
        'missing',
        'null',
        'array-low',
        'array-high',
        'number',
        'string',
        'object-low',
        'object-high',
        'boolean',
        'date',
        'timestamp',
      ]);
      expect(descending.map(document => document._id)).toEqual([
        'timestamp',
        'date',
        'boolean',
        'object-high',
        'object-low',
        'string',
        'number',
        'array-low',
        'array-high',
        'missing',
        'null',
        'empty-array',
      ]);
    });

    it('resolves dotted paths through arrays and selects directional extrema', async () => {
      await collection.insertMany([
        {
          _id: 'high',
          release: { targets: [{ priority: 4 }, { priority: 8 }] },
        },
        {
          _id: 'low',
          release: { targets: [{ priority: 7 }, { priority: 1 }] },
        },
        {
          _id: 'middle',
          release: { targets: [{ priority: 3 }] },
        },
        {
          _id: 'empty',
          release: { targets: [] },
        },
        {
          _id: 'missing',
          release: {},
        },
      ]);

      const ascending = await collection.find({})
        .sort({ 'release.targets.priority': 1, _id: 1 })
        .toArray();
      const descending = await collection.find({})
        .sort({ 'release.targets.priority': -1, _id: 1 })
        .toArray();

      expect(ascending.map(document => document._id))
        .toEqual(['empty', 'missing', 'low', 'middle', 'high']);
      expect(descending.map(document => document._id))
        .toEqual(['high', 'low', 'middle', 'empty', 'missing']);
    });

    if (backend === 's3') {
      it('preserves indexed dotted sort and limit performance', async () => {
        await collection.insertMany([
          { _id: 'high', group: 'stable', release: { sequence: 9 } },
          { _id: 'low', group: 'stable', release: { sequence: 1 } },
          { _id: 'middle', group: 'stable', release: { sequence: 4 } },
        ]);
        await collection.createIndex({ group: 1, 'release.sequence': 1 });
        s3sim.clearLogs();

        const result = await collection.find(
          { group: 'stable' },
          {
            sort: { 'release.sequence': 1 },
            limit: 1,
            explain: 'executionStats',
          },
        );

        expect(result.result?.map(document => document._id)).toEqual(['low']);
        expect(result.executionStats?.documentsLoaded).toBe(1);
        expect(s3sim.getDocumentAccessLog()).toHaveLength(1);
      });
    }
  });
}
