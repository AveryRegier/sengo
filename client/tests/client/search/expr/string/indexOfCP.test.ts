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
  needle?: string;
  nullable?: string | null;
  quantity?: number;
  publishedAt?: Date;
};

describe('$indexOfCP query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<Recipe>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Recipe>('index-of-cp-recipes');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      {
        _id: 'r1',
        category: 'dinner',
        title: 'cafétéria café',
        score: 20,
        needle: 'é',
        nullable: null,
        quantity: 7,
        publishedAt: new Date('2026-01-02T03:04:05.006Z'),
      },
      {
        _id: 'r2',
        category: 'dinner',
        title: '寿司sushi寿司',
        score: 10,
        needle: '寿',
      },
      {
        _id: 'r3',
        category: 'lunch',
        title: '😀xy😀',
        score: 30,
        needle: '😀',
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

  it('returns UTF-8 code point indices for fields and literals', async () => {
    const accented = await collection.find({
      $expr: { $eq: [{ $indexOfCP: ['$title', 'é'] }, 3] },
    }).toArray();
    const repeated = await collection.find({
      $expr: { $eq: [{ $indexOfCP: ['foo.foo', 'foo', 1] }, 4] },
    }, { sort: { _id: 1 } }).toArray();
    const supplementary = await collection.find({
      $expr: { $eq: [{ $indexOfCP: ['😀xy😀', '😀', 1] }, 3] },
    }, { sort: { _id: 1 } }).toArray();

    expect(accented.map(recipe => recipe._id)).toEqual(['r1']);
    expect(repeated.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(supplementary.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3', 'r4']);
  });

  it('supports start and end bounds and nested argument expressions', async () => {
    const offset = await collection.find({
      $expr: { $eq: [{ $indexOfCP: ['$title', 'a', 4] }, 8] },
    }).toArray();
    const bounded = await collection.find({
      $expr: { $eq: [{ $indexOfCP: ['vanilla', 'll', 0, 2] }, -1] },
    }, { sort: { _id: 1 } }).toArray();
    const nested = await collection.find({
      $expr: {
        $eq: [
          {
            $indexOfCP: [
              { $concat: ['$title', '!'] },
              '!',
              { $add: [1, 1] },
            ],
          },
          14,
        ],
      },
    }).toArray();

    expect(offset.map(recipe => recipe._id)).toEqual(['r1']);
    expect(bounded.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(nested.map(recipe => recipe._id)).toEqual(['r1']);
  });

  it('returns minus one for not found and invalid search ranges', async () => {
    const absent = await collection.find({
      $expr: { $eq: [{ $indexOfCP: ['$title', 'zzz'] }, -1] },
    }, { sort: { _id: 1 } }).toArray();
    const startPastEnd = await collection.find({
      $expr: { $eq: [{ $indexOfCP: ['$title', 'a', 5, 2] }, -1] },
    }, { sort: { _id: 1 } }).toArray();
    const startPastLength = await collection.find({
      $expr: { $eq: [{ $indexOfCP: ['$title', 'a', 30] }, -1] },
    }, { sort: { _id: 1 } }).toArray();

    expect(absent.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(startPastEnd.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(startPastLength.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3', 'r4']);
  });

  it('handles empty substrings and integer-valued doubles', async () => {
    const empty = await collection.find({
      $expr: { $eq: [{ $indexOfCP: ['$title', ''] }, 0] },
    }, { sort: { _id: 1 } }).toArray();
    const boundedEmpty = await collection.find({
      $expr: { $eq: [{ $indexOfCP: ['$title', '', 3, 3] }, -1] },
    }, { sort: { _id: 1 } }).toArray();
    const doubles = await collection.find({
      $expr: { $eq: [{ $indexOfCP: ['$title', 'a', 0.0, 30.0] }, 1] },
    }).toArray();

    expect(empty.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(boundedEmpty.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(doubles.map(recipe => recipe._id)).toEqual(['r1']);
  });

  it('returns null for null or missing input strings', async () => {
    const nullInput = await collection.find({
      $expr: { $eq: [{ $indexOfCP: [null, 'x'] }, null] },
    }, { sort: { _id: 1 } }).toArray();
    const missingInput = await collection.find({
      $expr: { $eq: [{ $indexOfCP: ['$missing', 'x'] }, null] },
    }, { sort: { _id: 1 } }).toArray();

    expect(nullInput.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(missingInput.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3', 'r4']);
  });

  it.each([
    ['numeric input', [7, '7'], 'int'],
    ['date input', [new Date('2026-01-01T00:00:00Z'), '2026'], 'date'],
    ['boolean input', [true, 'true'], 'bool'],
  ] as const)('rejects %s', async (_label, operands, type) => {
    const operation = collection.find({
      $expr: { $indexOfCP: operands },
    }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 40093,
      message: expect.stringContaining(
        `$indexOfCP requires a string as the first argument, found: ${type}`,
      ),
    });
  });

  it.each([
    ['null substring', ['$title', null], 'null'],
    ['missing substring', ['$title', '$missing'], 'missing'],
    ['numeric substring', ['$title', 7], 'int'],
  ] as const)('rejects %s', async (_label, operands, type) => {
    const operation = collection.find({
      $expr: { $indexOfCP: operands },
    }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 40094,
      message: expect.stringContaining(
        `$indexOfCP requires a string as the second argument, found: ${type}`,
      ),
    });
  });

  it.each([
    ['negative start', ['$title', 'a', -1], 40097, 'requires a nonnegative starting index'],
    ['fractional start', ['$title', 'a', 1.5], 40096, 'requires an integral starting index'],
    ['null start', ['$title', 'a', null], 40096, 'requires an integral starting index'],
    ['missing start', ['$title', 'a', '$missing'], 40096, 'requires an integral starting index'],
    ['string start', ['$title', 'a', '1'], 40096, 'requires an integral starting index'],
    ['negative end', ['$title', 'a', 0, -1], 40097, 'requires a nonnegative ending index'],
    ['fractional end', ['$title', 'a', 0, 2.5], 40096, 'requires an integral ending index'],
    ['null end', ['$title', 'a', 0, null], 40096, 'requires an integral ending index'],
    ['missing end', ['$title', 'a', 0, '$missing'], 40096, 'requires an integral ending index'],
    ['string end', ['$title', 'a', 0, '2'], 40096, 'requires an integral ending index'],
  ] as const)('rejects %s', async (_label, operands, code, message) => {
    const operation = collection.find({
      $expr: { $indexOfCP: operands },
    }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code,
      message: expect.stringContaining(message),
    });
  });

  it.each([
    ['zero arguments', []],
    ['one argument', ['$title']],
    ['five arguments', ['$title', 'a', 0, 1, 2]],
    ['scalar syntax', '$title'],
  ] as const)('rejects %s', async (_label, operand) => {
    const operation = collection.find({
      $expr: { $indexOfCP: operand },
    }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 28667,
      message: expect.stringContaining(
        'takes at least 2 arguments, and at most 4',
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
          { $indexOfCP: ['$title', 'é'] },
          3,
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
