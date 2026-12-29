import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import type { SengoCollection } from '../../../../src/client/collection';
import type { WithId } from '../../../../src/types';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Batch = {
  plant: string;
  yield: number;
  active?: boolean;
  codes?: string[];
};

type Sample = {
  area?: string;
  rank?: number;
  readings?: number | number[] | number[][] | null;
  batches?: Batch | Batch[] | null;
};

describe('$elemMatch query operator', () => {
  let client: SengoClient;
  let collection: SengoCollection<Sample>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    client = new SengoClient();
    s3sim = new S3BucketSimulator();
    collection = client.db('s3').collection<Sample>('elem-match-samples');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    const samples: Array<WithId<Sample>> = [
      {
        _id: 'split',
        area: 'greenhouse',
        rank: 1,
        readings: [58, 70, 92],
        batches: [
          { plant: 'north', yield: 10 },
          { plant: 'south', yield: 5 },
        ],
      },
      {
        _id: 'together',
        area: 'greenhouse',
        rank: 2,
        readings: [61, 66, 88],
        batches: [
          { plant: 'north', yield: 8 },
          { plant: 'south', yield: 9 },
        ],
      },
      {
        _id: 'low',
        area: 'greenhouse',
        rank: 3,
        readings: [40, 50],
        batches: [
          { plant: 'north', yield: 4 },
          { plant: 'east', yield: 12 },
        ],
      },
      {
        _id: 'scalar',
        area: 'laboratory',
        rank: 0,
        readings: 63,
        batches: { plant: 'south', yield: 9 },
      },
      {
        _id: 'complex',
        area: 'field',
        rank: 4,
        batches: [
          { plant: 'north', active: true, yield: 7, codes: ['a', 'b'] },
          { plant: 'south', active: false, yield: 11, codes: ['b', 'c'] },
        ],
      },
      { _id: 'null', readings: null, batches: null },
      { _id: 'empty', readings: [], batches: [] },
      { _id: 'missing' },
      { _id: 'arrays', readings: [[61, 66], [82, 83]] },
    ];

    for (const sample of samples) {
      const { _id, ...document } = sample;
      await collection.insertOne({ _id, ...document });
    }
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('requires scalar criteria to match one array element and excludes non-arrays', async () => {
    const matched = await collection.find({
      readings: { $elemMatch: { $gte: 60, $lt: 67 } },
    }).toArray();
    const impossible = await collection.find({
      readings: { $elemMatch: { $eq: null } },
    }).toArray();

    expect(matched.map(sample => sample._id)).toEqual(['together']);
    expect(impossible).toEqual([]);
  });

  it('requires embedded-document criteria to match one element', async () => {
    const ids = async (filter: Record<string, unknown>) =>
      (await collection.find(filter).toArray()).map(sample => sample._id).sort();

    expect(await ids({
      batches: {
        $elemMatch: {
          plant: 'south',
          yield: { $gte: 8 },
        },
      },
    })).toEqual(['complex', 'together']);

    expect(await ids({
      batches: {
        $elemMatch: {
          $or: [
            { plant: 'north', yield: { $gte: 9 } },
            { plant: 'east' },
          ],
        },
      },
    })).toEqual(['low', 'split']);

    expect(await ids({
      batches: {
        $elemMatch: {
          plant: { $not: { $eq: 'south' } },
        },
      },
    })).toEqual(['complex', 'low', 'split', 'together']);
  });

  it('keeps dotted-path conditions as independently satisfied array predicates', async () => {
    const samples = await collection.find({
      'batches.plant': 'south',
      'batches.yield': { $gte: 8 },
    }).toArray();

    expect(samples.map(sample => sample._id).sort()).toEqual([
      'complex',
      'scalar',
      'split',
      'together',
    ]);
  });

  it('handles empty criteria, nested array elements, and invalid operands', async () => {
    const readingIds = (await collection.find({
      readings: { $elemMatch: {} },
    }).toArray()).map(sample => sample._id);
    const batchIds = (await collection.find({
      batches: { $elemMatch: {} },
    }).toArray()).map(sample => sample._id).sort();
    const nestedIds = (await collection.find({
      readings: { $elemMatch: { $eq: [61, 66] } },
    }).toArray()).map(sample => sample._id);

    expect(readingIds).toEqual(['arrays']);
    expect(batchIds).toEqual(['complex', 'low', 'split', 'together']);
    expect(nestedIds).toEqual(['arrays']);

    for (const operand of [null, 3, [], 'south']) {
      await expect(collection.find({
        readings: { $elemMatch: operand },
      }).toArray()).rejects.toMatchObject({
        name: 'MongoServerError',
        code: 2,
        message: expect.stringContaining('$elemMatch needs an Object'),
      });
    }
  });

  it('integrates as a post-load predicate with an indexed sort and limit', async () => {
    await collection.createIndex({ area: 1, rank: 1 });
    s3sim.clearLogs();

    const result = await collection.find(
      {
        area: 'greenhouse',
        readings: { $elemMatch: { $gte: 60, $lt: 67 } },
      },
      {
        sort: { rank: 1 },
        limit: 1,
        explain: 'executionStats',
      },
    );

    expect(result.result?.map(sample => sample._id)).toEqual(['together']);
    expect(result.executionStats?.documentsLoaded).toBe(2);
    expect(result.executionStats?.expressionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({
        field: 'readings',
        operator: '$elemMatch',
        implemented: true,
        appliedAt: 'postLoad',
      }),
    ]));
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(2);
  });
});
