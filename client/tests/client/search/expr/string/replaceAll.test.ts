import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { MongoServerError } from '../../../../../src/errors';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

type CatalogItem = {
  _id: string;
  category: string;
  description: string;
  search?: string | null;
  replacement?: string | null;
  score: number;
};

describe('$replaceAll query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<CatalogItem>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<CatalogItem>('replace-all-catalog');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      {
        _id: 'item-a',
        category: 'dinner',
        description: 'blue berry blue cheese',
        search: 'blue',
        replacement: 'gold',
        score: 20,
      },
      {
        _id: 'item-b',
        category: 'dinner',
        description: 'Blue berry',
        search: 'blue',
        replacement: 'gold',
        score: 10,
      },
      {
        _id: 'item-c',
        category: 'lunch',
        description: 'cafe\u0301 au lait',
        search: 'caf\u00e9',
        replacement: 'coffee',
        score: 30,
      },
      {
        _id: 'item-d',
        category: 'lunch',
        description: 'yellow lemon',
        search: 'silver',
        replacement: 'green',
        score: 40,
      },
    ]);

    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('replaces all occurrences from field and literal expressions', async () => {
    const fields = await collection.find({
      $expr: {
        $eq: [
          {
            $replaceAll: {
              input: '$description',
              find: '$search',
              replacement: '$replacement',
            },
          },
          'gold berry gold cheese',
        ],
      },
    }).toArray();
    const nested = await collection.find({
      $expr: {
        $eq: [
          {
            $replaceAll: {
              input: { $concat: ['$description', ' blue'] },
              find: 'blue',
              replacement: 'gold',
            },
          },
          'gold berry gold cheese gold',
        ],
      },
    }).toArray();
    const literal = await collection.find({
      $expr: {
        $eq: [
          {
            $replaceAll: {
              input: 'red-red-red',
              find: 'red',
              replacement: 'green',
            },
          },
          'green-green-green',
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(fields.map(item => item._id)).toEqual(['item-a']);
    expect(nested.map(item => item._id)).toEqual(['item-a']);
    expect(literal.map(item => item._id)).toEqual([
      'item-a',
      'item-b',
      'item-c',
      'item-d',
    ]);
  });

  it('preserves input when matches differ by case or Unicode representation', async () => {
    const unmatched = await collection.find({
      $expr: {
        $eq: [
          {
            $replaceAll: {
              input: '$description',
              find: '$search',
              replacement: '$replacement',
            },
          },
          '$description',
        ],
      },
    }, { sort: { _id: 1 } }).toArray();
    const normalized = await collection.find({
      $expr: {
        $eq: [
          {
            $replaceAll: {
              input: 'caf\u00e9',
              find: 'cafe\u0301',
              replacement: 'coffee',
            },
          },
          'caf\u00e9',
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(unmatched.map(item => item._id)).toEqual([
      'item-b',
      'item-c',
      'item-d',
    ]);
    expect(normalized.map(item => item._id)).toEqual([
      'item-a',
      'item-b',
      'item-c',
      'item-d',
    ]);
  });

  it('returns null for null or missing operands', async () => {
    const expressions = [
      { $replaceAll: { input: null, find: 'blue', replacement: 'gold' } },
      { $replaceAll: { input: '$description', find: null, replacement: 'gold' } },
      { $replaceAll: { input: '$description', find: 'blue', replacement: null } },
      { $replaceAll: { input: '$missing', find: 'blue', replacement: 'gold' } },
      { $replaceAll: { input: '$description', find: '$missing', replacement: 'gold' } },
      { $replaceAll: { input: '$description', find: 'blue', replacement: '$missing' } },
    ] as const;

    for (const expression of expressions) {
      const found = await collection.find({
        $expr: { $eq: [expression, null] },
      }, { sort: { _id: 1 } }).toArray();

      expect(found.map(item => item._id)).toEqual([
        'item-a',
        'item-b',
        'item-c',
        'item-d',
      ]);
    }
  });

  it('supports empty find and replacement strings', async () => {
    const emptyFind = await collection.find({
      $expr: {
        $eq: [
          { $replaceAll: { input: 'abc', find: '', replacement: 'x' } },
          'xaxbxcx',
        ],
      },
    }, { sort: { _id: 1 } }).toArray();
    const emptyReplacement = await collection.find({
      $expr: {
        $eq: [
          { $replaceAll: { input: 'banana', find: 'an', replacement: '' } },
          'ba',
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(emptyFind.map(item => item._id)).toEqual([
      'item-a',
      'item-b',
      'item-c',
      'item-d',
    ]);
    expect(emptyReplacement.map(item => item._id)).toEqual([
      'item-a',
      'item-b',
      'item-c',
      'item-d',
    ]);
  });

  it.each([
    [
      'numeric input',
      { $replaceAll: { input: 7, find: '7', replacement: 'x' } },
      51746,
      "requires that 'input' be a string",
    ],
    [
      'array input',
      { $replaceAll: { input: [], find: 'a', replacement: 'x' } },
      51746,
      "requires that 'input' be a string",
    ],
    [
      'numeric find',
      { $replaceAll: { input: 'abc', find: 7, replacement: 'x' } },
      51745,
      "requires that 'find' be a string",
    ],
    [
      'object find',
      { $replaceAll: { input: 'abc', find: {}, replacement: 'x' } },
      51745,
      "requires that 'find' be a string",
    ],
    [
      'regex find',
      { $replaceAll: { input: 'abc', find: /a/, replacement: 'x' } },
      51745,
      "requires that 'find' be a string",
    ],
    [
      'numeric replacement',
      { $replaceAll: { input: 'abc', find: 'a', replacement: 7 } },
      51744,
      "requires that 'replacement' be a string",
    ],
    [
      'boolean replacement',
      { $replaceAll: { input: 'abc', find: 'a', replacement: false } },
      51744,
      "requires that 'replacement' be a string",
    ],
    [
      'numeric find after null input',
      { $replaceAll: { input: null, find: 7, replacement: 'x' } },
      51745,
      "requires that 'find' be a string",
    ],
    [
      'numeric replacement after null find',
      { $replaceAll: { input: 'abc', find: null, replacement: 7 } },
      51744,
      "requires that 'replacement' be a string",
    ],
  ] as const)('rejects %s operands', async (_label, expression, code, message) => {
    const operation = collection.find({ $expr: expression }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code,
      message: expect.stringContaining(message),
    });
  });

  it.each([
    [
      'missing input',
      { $replaceAll: { find: 'a', replacement: 'x' } },
      51749,
      "requires 'input' to be specified",
    ],
    [
      'missing find',
      { $replaceAll: { input: 'abc', replacement: 'x' } },
      51748,
      "requires 'find' to be specified",
    ],
    [
      'missing replacement',
      { $replaceAll: { input: 'abc', find: 'a' } },
      51747,
      "requires 'replacement' to be specified",
    ],
    [
      'non-object argument',
      { $replaceAll: '$description' },
      51751,
      'requires an object as an argument',
    ],
    [
      'unknown argument',
      {
        $replaceAll: {
          input: 'abc',
          find: 'a',
          replacement: 'x',
          other: 'y',
        },
      },
      51750,
      'found an unknown argument: other',
    ],
  ] as const)('rejects %s syntax', async (_label, expression, code, message) => {
    const operation = collection.find({ $expr: expression }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code,
      message: expect.stringContaining(message),
    });
  });

  it('preserves indexed sort and limit performance around post-load filtering', async () => {
    await collection.createIndex({ category: 1, score: 1 });
    s3sim.clearLogs();

    const explain = await collection.find({
      category: 'dinner',
      $expr: {
        $eq: [
          {
            $replaceAll: {
              input: '$description',
              find: '$search',
              replacement: '$replacement',
            },
          },
          'gold berry gold cheese',
        ],
      },
    }, {
      sort: { score: -1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(explain.result?.map(item => item._id)).toEqual(['item-a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(explain.executionStats?.expressionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({
        field: '$expr',
        operator: '$expr',
        implemented: true,
        appliedAt: 'postLoad',
      }),
    ]));
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
