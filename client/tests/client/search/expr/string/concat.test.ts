import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { MongoServerError } from '../../../../../src/errors';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id: string;
  category: string;
  prefix: string;
  name: string;
  suffix?: string | null;
  optional?: string | null;
  score: number;
  quantity: number;
  tags: string[];
};

describe('$concat query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<Recipe>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Recipe>('concat-recipes');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      {
        _id: 'r1',
        category: 'dinner',
        prefix: 'cedar',
        name: 'risotto',
        suffix: 'special',
        optional: null,
        score: 20,
        quantity: 7,
        tags: ['savory'],
      },
      {
        _id: 'r2',
        category: 'dinner',
        prefix: '',
        name: 'soup',
        suffix: '',
        score: 10,
        quantity: 3,
        tags: [],
      },
      {
        _id: 'r3',
        category: 'lunch',
        prefix: 'maple',
        name: 'salad',
        suffix: 'fresh',
        optional: 'ready',
        score: 30,
        quantity: 5,
        tags: ['bright', 'quick'],
      },
    ]);

    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('concatenates field, literal, and nested string expressions', async () => {
    const found = await collection.find({
      $expr: {
        $eq: [
          {
            $concat: [
              '$prefix',
              ' / ',
              { $concat: ['$name', '-', '$suffix'] },
              '!',
            ],
          },
          'cedar / risotto-special!',
        ],
      },
    }).toArray();

    expect(found.map(recipe => recipe._id)).toEqual(['r1']);
  });

  it('supports scalar, empty, and Unicode operands', async () => {
    const scalar = await collection.find({
      $expr: { $eq: [{ $concat: '$name' }, 'risotto'] },
    }).toArray();
    const empty = await collection.find({
      $expr: { $eq: [{ $concat: [] }, ''] },
    }, { sort: { _id: 1 } }).toArray();
    const unicode = await collection.find({
      $expr: { $eq: [{ $concat: ['Crème', ' brûlée'] }, 'Crème brûlée'] },
    }, { sort: { _id: 1 } }).toArray();

    expect(scalar.map(recipe => recipe._id)).toEqual(['r1']);
    expect(empty.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3']);
    expect(unicode.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3']);
  });

  it('returns null for null and missing operands and stops after null', async () => {
    const missing = await collection.find({
      $expr: { $eq: [{ $concat: ['$name', '$optional'] }, null] },
    }, { sort: { _id: 1 } }).toArray();
    const shortCircuited = await collection.find({
      $expr: { $eq: [{ $concat: [null, 3] }, null] },
    }, { sort: { _id: 1 } }).toArray();
    const nullOperand = await collection.find({
      $expr: { $eq: [{ $concat: null }, null] },
    }, { sort: { _id: 1 } }).toArray();

    expect(missing.map(recipe => recipe._id)).toEqual(['r1', 'r2']);
    expect(shortCircuited.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3']);
    expect(nullOperand.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3']);
  });

  it.each([
    ['number before null', { $concat: [3, null] }, 'int'],
    ['numeric field', { $concat: ['$name', '$quantity'] }, 'int'],
    ['boolean', { $concat: [true, '$name'] }, 'bool'],
    ['array', { $concat: ['$tags', '$name'] }, 'array'],
    ['object', { $concat: [{ kind: 'soup' }, '$name'] }, 'object'],
  ] as const)('rejects %s operands', async (_label, expression, type) => {
    const operation = collection.find({ $expr: expression }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 16702,
      message: expect.stringContaining(`$concat only supports strings, not ${type}`),
    });
  });

  it('preserves indexed sort and limit performance around post-load filtering', async () => {
    await collection.createIndex({ category: 1, score: 1 });
    s3sim.clearLogs();

    const explain = await collection.find({
      category: 'dinner',
      $expr: {
        $eq: [
          { $concat: ['$prefix', ' ', '$name'] },
          'cedar risotto',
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
