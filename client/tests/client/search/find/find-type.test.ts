import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../src/client/client';
import type { SengoCollection } from '../../../../src/client/collection';
import { MongoServerError } from '../../../../src/errors';
import { S3BucketSimulator } from '../../../repository/s3/S3BucketSimulator';

type Recipe = {
  section: string;
  rank: number;
  value?: string | number | boolean | Record<string, string> | unknown[] | null;
  batches?: Array<{ flavor?: unknown }>;
};

describe('$type query operator', () => {
  let client: SengoClient;
  let collection: SengoCollection<Recipe>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    client = new SengoClient();
    s3sim = new S3BucketSimulator();
    collection = client.db('s3').collection<Recipe>('type-recipes');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    for (const recipe of [
      { _id: 'number', section: 'main', rank: 1, value: 3 },
      { _id: 'string', section: 'main', rank: 2, value: 'three' },
      { _id: 'decimal', section: 'main', rank: 3, value: 3.25 },
      { _id: 'boolean', section: 'main', rank: 4, value: true },
      { _id: 'object', section: 'main', rank: 5, value: { note: 'sweet' } },
      { _id: 'array-mixed', section: 'main', rank: 6, value: ['salt', 4, false] },
      { _id: 'array-nested', section: 'main', rank: 7, value: [[1], { note: 'bitter' }] },
      { _id: 'array-empty', section: 'main', rank: 8, value: [] },
      { _id: 'null', section: 'main', rank: 9, value: null },
      { _id: 'missing', section: 'main', rank: 10 },
      {
        _id: 'batches',
        section: 'dessert',
        rank: 11,
        batches: [{ flavor: 'vanilla' }, { flavor: 2 }],
      },
    ]) {
      await collection.insertOne(recipe);
    }
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('matches aliases and BSON numeric codes', async () => {
    const ids = async (type: unknown) =>
      (await collection.find({ value: { $type: type } }).toArray())
        .map(recipe => recipe._id)
        .sort();

    expect(await ids('string')).toEqual(['array-mixed', 'string']);
    expect(await ids(2)).toEqual(['array-mixed', 'string']);
    expect(await ids('number')).toEqual(['array-mixed', 'decimal', 'number']);
    expect(await ids('bool')).toEqual(['array-mixed', 'boolean']);
    expect(await ids('object')).toEqual(['array-nested', 'object']);
    expect(await ids('array')).toEqual(['array-empty', 'array-mixed', 'array-nested']);
  });

  it('accepts multiple types and traverses array elements without traversing nested arrays', async () => {
    const aliases = await collection.find({
      value: { $type: ['string', 'bool'] },
    }).toArray();
    const codes = await collection.find({
      value: { $type: [2, 8] },
    }).toArray();
    const numbers = await collection.find({
      value: { $type: 'number' },
    }).toArray();

    expect(aliases.map(recipe => recipe._id).sort()).toEqual([
      'array-mixed',
      'boolean',
      'string',
    ]);
    expect(codes.map(recipe => recipe._id).sort()).toEqual([
      'array-mixed',
      'boolean',
      'string',
    ]);
    expect(numbers.map(recipe => recipe._id).sort()).toEqual([
      'array-mixed',
      'decimal',
      'number',
    ]);
  });

  it('distinguishes null from missing values and supports dotted array paths', async () => {
    const nullValues = await collection.find({
      value: { $type: 'null' },
    }).toArray();
    const numericFlavors = await collection.find({
      'batches.flavor': { $type: 'number' },
    }).toArray();
    const absent = await collection.find({
      batches: { $type: 'bool' },
    }).toArray();

    expect(nullValues.map(recipe => recipe._id)).toEqual(['null']);
    expect(numericFlavors.map(recipe => recipe._id)).toEqual(['batches']);
    expect(absent).toEqual([]);
  });

  it('supports $not and includes values that are missing or of another type', async () => {
    const recipes = await collection.find({
      value: { $not: { $type: 'string' } },
    }).toArray();

    expect(recipes.map(recipe => recipe._id).sort()).toEqual([
      'array-empty',
      'array-nested',
      'batches',
      'boolean',
      'decimal',
      'missing',
      'null',
      'number',
      'object',
    ]);
  });

  it.each([
    ['empty array', [], 9, /must match at least one type/i],
    ['unknown alias', 'text', 2, /unknown type name alias/i],
    ['invalid numeric code', 50, 2, /invalid numerical type code/i],
    ['null', null, 14, /represented as a number or a string/i],
    ['object', {}, 14, /represented as a number or a string/i],
    ['nested array', [['string']], 14, /represented as a number or a string/i],
  ])('rejects an invalid %s operand', async (_label, operand, code, message) => {
    const operation = collection.find({ value: { $type: operand } }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code });
    await expect(operation).rejects.toThrow(message);
  });

  it('evaluates post-load while preserving indexed sort and limit efficiency', async () => {
    await collection.createIndex({ section: 1, rank: 1 });
    s3sim.clearLogs();

    const result = await collection.find(
      {
        section: 'main',
        value: { $type: 'string' },
      },
      {
        sort: { rank: 1 },
        limit: 1,
        explain: 'executionStats',
      },
    );

    expect(result.result?.map(recipe => recipe._id)).toEqual(['string']);
    expect(result.executionStats?.stage).toBe('INDEX_LOOKUP');
    expect(result.executionStats?.documentsLoaded).toBe(2);
    expect(result.executionStats?.expressionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({
        field: 'value',
        operator: '$type',
        implemented: true,
        appliedAt: 'postLoad',
      }),
    ]));
    expect(s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(2);
  });
});
