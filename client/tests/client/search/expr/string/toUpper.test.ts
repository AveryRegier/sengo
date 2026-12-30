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

describe('$toUpper query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<Recipe>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Recipe>('to-upper-recipes');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      {
        _id: 'r1',
        category: 'dinner',
        title: 'Cedar Risotto',
        score: 20,
        nullable: null,
        quantity: 7.5,
        publishedAt: new Date('2026-01-02T03:04:05.006Z'),
      },
      {
        _id: 'r2',
        category: 'dinner',
        title: 'soup 2026',
        score: 10,
      },
      {
        _id: 'r3',
        category: 'lunch',
        title: '',
        score: 30,
        nullable: 'ready',
      },
    ]);

    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('uppercases fields, literals, and single-item argument arrays', async () => {
    const field = await collection.find({
      $expr: { $eq: [{ $toUpper: '$title' }, 'CEDAR RISOTTO'] },
    }).toArray();
    const literal = await collection.find({
      $expr: { $eq: [{ $toUpper: 'quiet recipe' }, 'QUIET RECIPE'] },
    }, { sort: { _id: 1 } }).toArray();
    const wrapped = await collection.find({
      $expr: { $eq: [{ $toUpper: ['$title'] }, 'SOUP 2026'] },
    }).toArray();

    expect(field.map(recipe => recipe._id)).toEqual(['r1']);
    expect(literal.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3']);
    expect(wrapped.map(recipe => recipe._id)).toEqual(['r2']);
  });

  it('evaluates nested string expressions before uppercasing', async () => {
    const found = await collection.find({
      $expr: {
        $eq: [
          {
            $toUpper: {
              $cond: [
                { $eq: ['$title', ''] },
                'empty item',
                '$title',
              ],
            },
          },
          'EMPTY ITEM',
        ],
      },
    }).toArray();

    expect(found.map(recipe => recipe._id)).toEqual(['r3']);
  });

  it('returns an empty string for null, missing, and empty values', async () => {
    const nullLiteral = await collection.find({
      $expr: { $eq: [{ $toUpper: null }, ''] },
    }, { sort: { _id: 1 } }).toArray();
    const missing = await collection.find({
      $expr: { $eq: [{ $toUpper: '$missing' }, ''] },
    }, { sort: { _id: 1 } }).toArray();
    const emptyField = await collection.find({
      $expr: { $eq: [{ $toUpper: '$title' }, ''] },
    }).toArray();
    const nullField = await collection.find({
      $expr: { $eq: [{ $toUpper: '$nullable' }, ''] },
    }, { sort: { _id: 1 } }).toArray();

    expect(nullLiteral.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3']);
    expect(missing.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3']);
    expect(emptyField.map(recipe => recipe._id)).toEqual(['r3']);
    expect(nullField.map(recipe => recipe._id)).toEqual(['r1', 'r2']);
  });

  it('converts numeric and date operands to strings before uppercasing', async () => {
    const numeric = await collection.find({
      $expr: { $eq: [{ $toUpper: '$quantity' }, '7.5'] },
    }).toArray();
    const date = await collection.find({
      $expr: {
        $eq: [
          { $toUpper: '$publishedAt' },
          '2026-01-02T03:04:05.006Z',
        ],
      },
    }).toArray();

    expect(numeric.map(recipe => recipe._id)).toEqual(['r1']);
    expect(date.map(recipe => recipe._id)).toEqual(['r1']);
  });

  it.each([
    ['boolean', true, "can't convert from BSON type bool to String"],
    [
      'object',
      { text: 'value' },
      "can't convert from BSON type object to String",
    ],
  ] as const)('rejects %s operands', async (_label, operand, message) => {
    const operation = collection.find({
      $expr: { $toUpper: operand },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 16007,
      message: expect.stringContaining(message),
    });
  });

  it.each([
    ['zero arguments', []],
    ['multiple arguments', ['a', 'b']],
  ] as const)('rejects %s in array syntax', async (_label, operand) => {
    const operation = collection.find({
      $expr: { $toUpper: operand },
    }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 16020,
      message: expect.stringContaining(
        'Expression $toUpper takes exactly 1 arguments',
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
          { $toUpper: '$title' },
          'CEDAR RISOTTO',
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
