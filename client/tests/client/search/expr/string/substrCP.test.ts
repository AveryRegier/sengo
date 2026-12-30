import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { MongoServerError } from '../../../../../src/errors';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id: string;
  category: string;
  title: string;
  score: number;
  nullable?: string | null;
  start?: number;
  count?: number;
  publishedAt?: Date;
};

describe('$substrCP query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<Recipe>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Recipe>('substr-cp-recipes');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      {
        _id: 'r1',
        category: 'dinner',
        title: 'cafétéria',
        score: 20,
        nullable: null,
        start: 3,
        count: 4,
        publishedAt: new Date('2026-01-02T03:04:05.006Z'),
      },
      {
        _id: 'r2',
        category: 'dinner',
        title: '寿司sushi',
        score: 10,
      },
      {
        _id: 'r3',
        category: 'lunch',
        title: '😀xy',
        score: 30,
      },
      {
        _id: 'r4',
        category: 'lunch',
        title: '',
        score: 40,
      },
    ]);

    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('slices fields by UTF-8 code point positions', async () => {
    const accented = await collection.find({
      $expr: { $eq: [{ $substrCP: ['$title', 3, 4] }, 'étér'] },
    }).toArray();
    const multibyte = await collection.find({
      $expr: { $eq: [{ $substrCP: ['$title', 0, 3] }, '😀xy'] },
    }).toArray();
    const emoji = await collection.find({
      $expr: { $eq: [{ $substrCP: ['$title', 0, 2] }, '😀x'] },
    }).toArray();

    expect(accented.map(recipe => recipe._id)).toEqual(['r1']);
    expect(multibyte.map(recipe => recipe._id)).toEqual(['r3']);
    expect(emoji.map(recipe => recipe._id)).toEqual(['r3']);
  });

  it('clamps out-of-range starts and counts and accepts zero count', async () => {
    const pastEnd = await collection.find({
      $expr: { $eq: [{ $substrCP: ['$title', 20, 2] }, ''] },
    }, { sort: { _id: 1 } }).toArray();
    const longCount = await collection.find({
      $expr: { $eq: [{ $substrCP: ['$title', 7, 10] }, 'ia'] },
    }).toArray();
    const zeroCount = await collection.find({
      $expr: { $eq: [{ $substrCP: ['$title', 0, 0] }, ''] },
    }, { sort: { _id: 1 } }).toArray();

    expect(pastEnd.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(longCount.map(recipe => recipe._id)).toEqual(['r1']);
    expect(zeroCount.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3', 'r4']);
  });

  it('accepts integer-valued doubles and nested argument expressions', async () => {
    const doubles = await collection.find({
      $expr: { $eq: [{ $substrCP: ['$title', 0.0, 2.0] }, '😀x'] },
    }).toArray();
    const nested = await collection.find({
      $expr: {
        $eq: [
          {
            $substrCP: [
              { $concat: ['$title', '!'] },
              1,
              { $add: [1, 2] },
            ],
          },
          'afé',
        ],
      },
    }).toArray();

    expect(doubles.map(recipe => recipe._id)).toEqual(['r3']);
    expect(nested.map(recipe => recipe._id)).toEqual(['r1']);
  });

  it('converts numeric and date inputs to strings', async () => {
    const numeric = await collection.find({
      $expr: { $eq: [{ $substrCP: [7, 0, 2] }, '7'] },
    }, { sort: { _id: 1 } }).toArray();
    const date = await collection.find({
      $expr: {
        $eq: [
          { $substrCP: ['$publishedAt', 0, 4] },
          '2026',
        ],
      },
    }).toArray();

    expect(numeric.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(date.map(recipe => recipe._id)).toEqual(['r1']);
  });

  it('returns an empty string for null or missing input', async () => {
    const nullInput = await collection.find({
      $expr: { $eq: [{ $substrCP: [null, 0, 2] }, ''] },
    }, { sort: { _id: 1 } }).toArray();
    const missingInput = await collection.find({
      $expr: { $eq: [{ $substrCP: ['$missing', 0, 2] }, ''] },
    }, { sort: { _id: 1 } }).toArray();

    expect(nullInput.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(missingInput.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3', 'r4']);
  });

  it.each([
    ['boolean input', [true, 0, 2], "can't convert from BSON type bool to String"],
    ['array input', [['a'], 0, 2], "can't convert from BSON type array to String"],
    ['object input', [{ text: 'a' }, 0, 2], "can't convert from BSON type object to String"],
  ] as const)('rejects %s', async (_label, operands, message) => {
    const operation = collection.find({
      $expr: { $substrCP: operands },
    }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 16007,
      message: expect.stringContaining(message),
    });
  });

  it.each([
    [
      'negative start',
      ['$title', -1, 2],
      34455,
      'starting index must be nonnegative integer',
    ],
    [
      'fractional start',
      ['$title', 1.5, 2],
      34451,
      'starting index cannot be represented as a 32-bit integral value',
    ],
    [
      'missing start',
      ['$title', '$missing', 2],
      34450,
      'starting index must be a numeric type (is BSON type missing)',
    ],
    [
      'null start',
      ['$title', null, 2],
      34450,
      'starting index must be a numeric type (is BSON type null)',
    ],
    [
      'string start',
      ['$title', '1', 2],
      34450,
      'starting index must be a numeric type (is BSON type string)',
    ],
    [
      'negative count',
      ['$title', 0, -1],
      34454,
      'length must be a nonnegative integer',
    ],
    [
      'fractional count',
      ['$title', 0, 1.5],
      34453,
      'length cannot be represented as a 32-bit integral value',
    ],
    [
      'missing count',
      ['$title', 0, '$missing'],
      34452,
      'length must be a numeric type (is BSON type missing)',
    ],
    [
      'null count',
      ['$title', 0, null],
      34452,
      'length must be a numeric type (is BSON type null)',
    ],
    [
      'string count',
      ['$title', 0, '2'],
      34452,
      'length must be a numeric type (is BSON type string)',
    ],
  ] as const)('rejects %s', async (_label, operands, code, message) => {
    const operation = collection.find({
      $expr: { $substrCP: operands },
    }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code,
      message: expect.stringContaining(message),
    });
  });

  it.each([
    ['zero arguments', []],
    ['two arguments', ['$title', 0]],
    ['four arguments', ['$title', 0, 1, 2]],
    ['scalar syntax', '$title'],
  ] as const)('rejects %s', async (_label, operands) => {
    const operation = collection.find({
      $expr: { $substrCP: operands },
    }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 16020,
      message: expect.stringContaining(
        'Expression $substrCP takes exactly 3 arguments',
      ),
    });
  });

  it('preserves indexed sort and limit performance around post-load filtering', async () => {
    await collection.createIndex({ category: 1, score: 1 });
    s3sim.clearLogs();

    const explain = await collection.find({
      category: 'dinner',
      $expr: {
        $eq: [
          { $substrCP: ['$title', 0, 3] },
          'caf',
        ],
      },
    }, {
      sort: { score: -1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(explain.result?.map(recipe => recipe._id)).toEqual(['r1']);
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
