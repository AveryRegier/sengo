import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import type { SengoCollection } from '../../../../src/client/collection';
import { MongoNotImplementedError } from '../../../../src/errors';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Facility = {
  _id?: string;
  category?: string;
  flags?: number;
  score?: number;
  location?: {
    type: string;
    coordinates: number[];
  };
  inventory?: { code: number }[];
};

const point = { type: 'Point', coordinates: [-73.9, 40.7] };
const polygon = {
  type: 'Polygon',
  coordinates: [[
    [-74.1, 40.5],
    [-73.7, 40.5],
    [-73.7, 40.9],
    [-74.1, 40.9],
    [-74.1, 40.5],
  ]],
};

const unsupportedQueries: Array<{
  operator: string;
  query: Record<string, unknown>;
}> = [
  { operator: '$bitsAllSet', query: { flags: { $bitsAllSet: [0, 2] } } },
  { operator: '$bitsAllClear', query: { flags: { $bitsAllClear: [0, 1] } } },
  { operator: '$bitsAnySet', query: { flags: { $bitsAnySet: [0, 1] } } },
  { operator: '$bitsAnyClear', query: { flags: { $bitsAnyClear: [0, 1] } } },
  {
    operator: '$jsonSchema',
    query: {
      $jsonSchema: {
        required: ['category'],
        properties: { category: { bsonType: 'string' } },
      },
    },
  },
  { operator: '$where', query: { $where: 'this.score >= 2' } },
  {
    operator: '$geoIntersects',
    query: { location: { $geoIntersects: { $geometry: polygon } } },
  },
  {
    operator: '$geoWithin',
    query: { location: { $geoWithin: { $geometry: polygon } } },
  },
  {
    operator: '$near',
    query: { location: { $near: { $geometry: point, $maxDistance: 10_000 } } },
  },
  {
    operator: '$nearSphere',
    query: { location: { $nearSphere: { $geometry: point, $maxDistance: 10_000 } } },
  },
];

describe('unsupported MongoDB query operators', () => {
  let client: SengoClient;
  let collection: SengoCollection<Facility>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    client = new SengoClient();
    s3sim = new S3BucketSimulator();
    collection = client.db('s3').collection<Facility>('facilities');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };
    await collection.insertMany([
      {
        _id: 'north-yard',
        category: 'warehouse',
        flags: 5,
        score: 2,
        location: point,
        inventory: [{ code: 4 }],
      },
      {
        _id: 'south-yard',
        category: 'depot',
        flags: 2,
        score: 4,
        inventory: [{ code: 9 }],
      },
    ]);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it.each(unsupportedQueries)(
    'rejects $operator outside explain mode',
    async ({ operator, query }) => {
      const operation = collection.find(query).toArray();

      await expect(operation).rejects.toBeInstanceOf(MongoNotImplementedError);
      await expect(operation).rejects.toThrow(operator);
      expect(s3sim.getLogs().filter(log =>
        log.command === 'getObject' && log.key.includes('/data/'),
      )).toHaveLength(0);
    },
  );

  it('rejects unsupported operators nested under supported query operators', async () => {
    const queries = [
      {
        $and: [
          { category: { $exists: true } },
          { flags: { $bitsAnySet: [1] } },
        ],
      },
      {
        $or: [
          { score: 0 },
          { inventory: { $elemMatch: { code: { $bitsAllClear: [0] } } } },
        ],
      },
      {
        location: {
          $not: {
            $geoWithin: { $geometry: polygon },
          },
        },
      },
    ];

    for (const query of queries) {
      await expect(collection.find(query).toArray())
        .rejects.toBeInstanceOf(MongoNotImplementedError);
    }
  });

  it('rejects unsupported operators through every read operation', async () => {
    const query = { flags: { $bitsAllSet: 1 } };
    const operations = [
      () => collection.findOne(query),
      () => collection.countDocuments(query),
      () => collection.distinct('category', query),
    ];

    for (const operation of operations) {
      await expect(operation()).rejects.toBeInstanceOf(MongoNotImplementedError);
    }
  });

  it('rejects unsupported operators in write filters before writing', async () => {
    const filter = { flags: { $bitsAllClear: [0] } };
    const operations = [
      () => collection.updateOne(filter, { $set: { score: 7 } }),
      () => collection.updateMany(filter, { $set: { score: 7 } }),
      () => collection.replaceOne(filter, { category: 'closed', score: 0 }),
      () => collection.deleteOne(filter),
      () => collection.deleteMany(filter),
      () => collection.findOneAndUpdate(filter, { $set: { score: 7 } }),
      () => collection.findOneAndReplace(filter, { category: 'closed', score: 0 }),
      () => collection.findOneAndDelete(filter),
      () => collection.bulkWrite([{
        updateOne: { filter, update: { $set: { score: 7 } } },
      }]),
    ];

    for (const operation of operations) {
      await expect(operation()).rejects.toBeInstanceOf(MongoNotImplementedError);
    }
    expect(s3sim.getLogs().filter(log => log.command === 'putObject')).toHaveLength(0);
  });

  it.each(unsupportedQueries)(
    'reports $operator as unimplemented in explain mode',
    async ({ operator, query }) => {
      const result = await collection.find(query, { explain: 'executionStats' });

      expect(result.executionStats?.expressionStats).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            operator,
            implemented: false,
            appliedAt: 'notApplied',
          }),
        ]),
      );
    },
  );
});
