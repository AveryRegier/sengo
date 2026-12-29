import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import type { SengoCollection } from '../../../src/client/collection';
import { MongoServerError } from '../../../src/errors';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';

type Stock = {
  warehouse: string;
  quantity: number;
  fragile?: boolean;
};

type CatalogItem = {
  _id: string;
  name: string;
  category: string;
  rank: number;
  details: {
    color: string;
    dimensions: {
      width: number;
      height: number;
    };
    aliases: string[];
  };
  stock: Stock[];
  scores: number[];
  note?: string;
};

const items: CatalogItem[] = [
  {
    _id: 'journal',
    name: 'Field Journal',
    category: 'stationery',
    rank: 2,
    details: {
      color: 'blue',
      dimensions: { width: 8, height: 11 },
      aliases: ['ledger', 'logbook', 'fieldbook'],
    },
    stock: [
      { warehouse: 'north', quantity: 5, fragile: true },
      { warehouse: 'south', quantity: 20, fragile: false },
      { warehouse: 'east', quantity: 35 },
    ],
    scores: [72, 91, 88, 95, 61],
    note: 'draft',
  },
  {
    _id: 'notebook',
    name: 'Pocket Notebook',
    category: 'stationery',
    rank: 1,
    details: {
      color: 'red',
      dimensions: { width: 6, height: 9 },
      aliases: ['memo'],
    },
    stock: [
      { warehouse: 'south', quantity: 2, fragile: true },
      { warehouse: 'west', quantity: 12 },
    ],
    scores: [40, 50],
  },
];

describe('dotted and array projection compatibility', () => {
  let client: SengoClient;
  let collection: SengoCollection<CatalogItem>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    client = new SengoClient();
    s3sim = new S3BucketSimulator();
    collection = client.db('s3').collection<CatalogItem>('catalog-projection');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    for (const item of items) {
      await collection.insertOne(item);
    }
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('includes dotted and nested fields while preserving their document shape', async () => {
    const dotted = await collection.find({ _id: 'journal' })
      .project({
        'details.dimensions.width': 1,
        'stock.warehouse': 1,
        _id: 0,
      })
      .toArray();
    const nested = await collection.find({ _id: 'journal' }, {
      projection: {
        details: {
          dimensions: {
            height: 1,
          },
        },
      },
    }).toArray();

    expect(dotted).toEqual([{
      details: { dimensions: { width: 8 } },
      stock: [
        { warehouse: 'north' },
        { warehouse: 'south' },
        { warehouse: 'east' },
      ],
    }]);
    expect(nested).toEqual([{
      _id: 'journal',
      details: { dimensions: { height: 11 } },
    }]);
  });

  it('excludes dotted fields inside objects and arrays without removing siblings', async () => {
    const projected = await collection.find({ _id: 'journal' }, {
      projection: {
        _id: 0,
        'details.dimensions.width': 0,
        'stock.fragile': 0,
      },
    }).toArray();
    const { _id: _ignored, ...expected } = items[0];

    expect(projected).toEqual([{
      ...expected,
      details: {
        ...expected.details,
        dimensions: { height: 11 },
      },
      stock: [
        { warehouse: 'north', quantity: 5 },
        { warehouse: 'south', quantity: 20 },
        { warehouse: 'east', quantity: 35 },
      ],
    }]);
  });

  it('keeps missing projected array fields as empty embedded objects', async () => {
    const projected = await collection.find({ _id: 'journal' })
      .project({ 'stock.fragile': 1, _id: 0 })
      .toArray();

    expect(projected).toEqual([{
      stock: [
        { fragile: true },
        { fragile: false },
        {},
      ],
    }]);
  });

  it('supports positive, negative, zero, and skipped $slice projections', async () => {
    const standalone = await collection.find({ _id: 'journal' }, {
      projection: { scores: { $slice: 2 } },
    }).toArray();
    const negativeWithInclusion = await collection.find({ _id: 'journal' })
      .project({
        _id: 0,
        name: 1,
        scores: { $slice: -2 },
      })
      .toArray();
    const skipped = await collection.find({ _id: 'journal' })
      .project({ scores: { $slice: [1, 3] } })
      .toArray();
    const zero = await collection.find({ _id: 'journal' }, {
      projection: { scores: { $slice: 0 } },
    }).toArray();

    expect(standalone).toEqual([{ ...items[0], scores: [72, 91] }]);
    expect(negativeWithInclusion).toEqual([{
      name: 'Field Journal',
      scores: [95, 61],
    }]);
    expect(skipped).toEqual([{
      _id: 'journal',
      scores: [91, 88, 95],
    }]);
    expect(zero).toEqual([{ ...items[0], scores: [] }]);
  });

  it('slices embedded arrays with inclusion and exclusion projection semantics', async () => {
    const included = await collection.find({ _id: 'journal' }, {
      projection: {
        name: 1,
        'details.aliases': { $slice: 2 },
      },
    }).toArray();
    const standalone = await collection.find({ _id: 'journal' })
      .project({ 'details.aliases': { $slice: -1 } })
      .toArray();

    expect(included).toEqual([{
      _id: 'journal',
      name: 'Field Journal',
      details: { aliases: ['ledger', 'logbook'] },
    }]);
    expect(standalone).toEqual([{
      ...items[0],
      details: {
        ...items[0].details,
        aliases: ['fieldbook'],
      },
    }]);
  });

  it('retains query predicates needed for positional projection', async () => {
    const scalar = await collection.find({
      _id: 'journal',
      scores: 91,
    }).toArray();
    const dotted = await collection.find({
      _id: 'journal',
      'stock.warehouse': 'south',
    }).toArray();
    const elemMatch = await collection.find({
      _id: 'journal',
      stock: { $elemMatch: { quantity: 20, fragile: false } },
    }).toArray();

    expect(scalar.map(item => item._id)).toEqual(['journal']);
    expect(dotted.map(item => item._id)).toEqual(['journal']);
    expect(elemMatch.map(item => item._id)).toEqual(['journal']);
  });

  it('projects the first array element selected by positional query criteria', async () => {
    const scalar = await collection.find({
      _id: 'journal',
      scores: 91,
    }, {
      projection: { _id: 0, 'scores.$': 1 },
    }).toArray();
    const dotted = await collection.find({
      _id: 'journal',
      'stock.warehouse': 'south',
    }).project({ 'stock.$': 1 }).toArray();
    const elemMatchQuery = await collection.find({
      _id: 'journal',
      stock: { $elemMatch: { quantity: { $gte: 20 }, fragile: false } },
    }).project({
      _id: 0,
      name: 1,
      'stock.$': 1,
    }).toArray();

    expect(scalar).toEqual([{ scores: [91] }]);
    expect(dotted).toEqual([{
      _id: 'journal',
      stock: [{ warehouse: 'south', quantity: 20, fragile: false }],
    }]);
    expect(elemMatchQuery).toEqual([{
      name: 'Field Journal',
      stock: [{ warehouse: 'south', quantity: 20, fragile: false }],
    }]);
  });

  it('projects only the first element matching $elemMatch projection criteria', async () => {
    const embedded = await collection.find({ _id: 'journal' }, {
      projection: {
        stock: { $elemMatch: { quantity: { $gte: 10 } } },
      },
    }).toArray();
    const noMatch = await collection.find({ _id: 'notebook' })
      .project({
        name: 1,
        stock: { $elemMatch: { quantity: { $gte: 100 } } },
      })
      .toArray();
    const scalar = await collection.find({ _id: 'journal' }, {
      projection: {
        scores: { $elemMatch: { $gt: 90 } },
      },
    }).toArray();

    expect(embedded).toEqual([{
      _id: 'journal',
      stock: [{ warehouse: 'south', quantity: 20, fragile: false }],
    }]);
    expect(noMatch).toEqual([{
      _id: 'notebook',
      name: 'Pocket Notebook',
    }]);
    expect(scalar).toEqual([{
      _id: 'journal',
      scores: [91],
    }]);
  });

  it('rejects invalid array projection forms', async () => {
    const invalidSlice = collection.find({ _id: 'journal' }, {
      projection: { scores: { $slice: [1, -2] } },
    }).toArray();
    const invalidPositional = collection.find({})
      .project({ 'stock.$.quantity': 1 })
      .toArray();

    await expect(invalidSlice).rejects.toMatchObject({
      name: MongoServerError.name,
      code: 28724,
    });
    await expect(invalidPositional).rejects.toMatchObject({
      name: MongoServerError.name,
      code: 31394,
    });
  });

  it('preserves indexed sort and limit document-load efficiency with projection', async () => {
    await collection.createIndex({ category: 1, rank: 1 });
    s3sim.clearLogs();

    const projected = await collection.find(
      { category: 'stationery' },
      {
        sort: { rank: 1 },
        limit: 1,
        projection: {
          name: 1,
          'details.aliases': { $slice: 1 },
          stock: { $elemMatch: { quantity: { $gte: 10 } } },
        },
      },
    ).toArray();

    expect(projected).toEqual([{
      _id: 'notebook',
      name: 'Pocket Notebook',
      details: { aliases: ['memo'] },
      stock: [{ warehouse: 'west', quantity: 12 }],
    }]);
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
