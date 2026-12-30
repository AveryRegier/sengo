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
  quantity?: number;
  publishedAt?: Date;
};

describe('$strLenCP query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<Recipe>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Recipe>('str-len-cp-recipes');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      {
        _id: 'r1',
        category: 'dinner',
        title: 'cafétéria',
        score: 20,
        nullable: null,
        quantity: 7.5,
        publishedAt: new Date('2026-01-02T03:04:05.006Z'),
      },
      {
        _id: 'r2',
        category: 'dinner',
        title: '寿司',
        score: 10,
      },
      {
        _id: 'r3',
        category: 'lunch',
        title: '',
        score: 30,
      },
      {
        _id: 'r4',
        category: 'lunch',
        title: '😀x',
        score: 40,
      },
    ]);

    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('counts UTF-8 code points in fields and literals', async () => {
    const field = await collection.find({
      $expr: { $eq: [{ $strLenCP: '$title' }, 9] },
    }).toArray();
    const multibyte = await collection.find({
      $expr: { $eq: [{ $strLenCP: '€λA' }, 3] },
    }, { sort: { _id: 1 } }).toArray();
    const empty = await collection.find({
      $expr: { $eq: [{ $strLenCP: '$title' }, 0] },
    }).toArray();

    expect(field.map(recipe => recipe._id)).toEqual(['r1']);
    expect(multibyte.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(empty.map(recipe => recipe._id)).toEqual(['r3']);
  });

  it('counts combining marks and supplementary symbols as separate code points', async () => {
    const combining = await collection.find({
      $expr: { $eq: [{ $strLenCP: 'e\u0301' }, 2] },
    }, { sort: { _id: 1 } }).toArray();
    const emoji = await collection.find({
      $expr: { $eq: [{ $strLenCP: '😀' }, 1] },
    }, { sort: { _id: 1 } }).toArray();

    expect(combining.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(emoji.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3', 'r4']);
  });

  it('evaluates nested expressions and accepts one-item argument arrays', async () => {
    const nested = await collection.find({
      $expr: {
        $eq: [
          { $strLenCP: { $concat: ['$title', '!'] } },
          10,
        ],
      },
    }).toArray();
    const wrapped = await collection.find({
      $expr: { $eq: [{ $strLenCP: ['$title'] }, 2] },
    }, { sort: { _id: 1 } }).toArray();

    expect(nested.map(recipe => recipe._id)).toEqual(['r1']);
    expect(wrapped.map(recipe => recipe._id)).toEqual(['r2', 'r4']);
  });

  it.each([
    ['null literal', null, 'null'],
    ['missing field', '$missing', 'missing'],
    ['numeric literal', 7, 'int'],
    ['numeric field', '$quantity', 'double'],
    ['boolean', true, 'bool'],
    ['object', { text: 'a' }, 'object'],
    ['date field', '$publishedAt', 'date'],
  ] as const)('rejects %s operands', async (_label, operand, type) => {
    const operation = collection.find({
      $expr: { $strLenCP: operand },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 34471,
      message: expect.stringContaining(
        `$strLenCP requires a string argument, found: ${type}`,
      ),
    });
  });

  it.each([
    ['zero arguments', []],
    ['multiple arguments', ['a', 'b']],
  ] as const)('rejects %s in array syntax', async (_label, operand) => {
    const operation = collection.find({
      $expr: { $strLenCP: operand },
    }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 16020,
      message: expect.stringContaining(
        'Expression $strLenCP takes exactly 1 arguments',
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
          { $strLenCP: '$title' },
          9,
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
