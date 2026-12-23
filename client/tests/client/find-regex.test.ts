import { beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../src/client/client';
import type { SengoCollection } from '../../src/client/collection';
import { MongoServerError } from '../../src/errors';
import { S3BucketSimulator } from '../repository/s3/S3BucketSimulator';

type Recipe = {
  sku?: unknown;
  title: string;
  category: string;
  rank: number;
  notes?: string | null;
  tags?: unknown;
};

describe('$regex query operator', () => {
  let client: SengoClient;
  let collection: SengoCollection<Recipe>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    client = new SengoClient();
    s3sim = new S3BucketSimulator();
    collection = client.db('s3').collection<Recipe>('regex-recipes');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      {
        _id: 'alpha',
        sku: 'abc123',
        title: 'Stone Soup',
        category: 'pantry',
        rank: 4,
        notes: 'First line\nSecond line',
        tags: ['quick', 'Vegan'],
      },
      {
        _id: 'bravo',
        sku: 'abc789',
        title: 'Apple Stew',
        category: 'bakery',
        rank: 2,
        notes: 'Single\nblueberry line',
        tags: ['slow', 'vegan'],
      },
      {
        _id: 'charlie',
        sku: 'xyz789',
        title: 'Berry Cake',
        category: 'bakery',
        rank: 1,
        notes: 'Many spaces before     line',
        tags: [],
      },
      {
        _id: 'delta',
        sku: 'Abc789',
        title: 'Fig Tart',
        category: 'bakery',
        rank: 3,
        notes: 'Multiple\nline description',
        tags: ['sweet'],
      },
      {
        _id: 'echo',
        sku: 789,
        title: 'Literal Number',
        category: 'pantry',
        rank: 1,
        tags: [7, 'dessert'],
      },
      {
        _id: 'foxtrot',
        title: 'Missing SKU',
        category: 'other',
        rank: 1,
        notes: null,
        tags: [['nested', 'soup']],
      },
      {
        _id: 'golf',
        sku: ['ABC456', 'other'],
        title: 'Array SKU',
        category: 'other',
        rank: 2,
        notes: 'x\nSOUP',
      },
      {
        _id: 'hotel',
        sku: null,
        title: 'Null SKU',
        category: 'other',
        rank: 3,
        tags: { label: 'vegan' },
      },
    ]);
    s3sim.clearLogs();
  });

  it('matches string patterns, regular expression objects, and case-insensitive prefixes', async () => {
    const stringPattern = await collection.find(
      { sku: { $regex: '789$' } },
      { sort: { _id: 1 } },
    ).toArray();
    const directPattern = await collection.find(
      { sku: /^abc/i },
      { sort: { _id: 1 } },
    ).toArray();
    const optionPattern = await collection.find(
      { sku: { $regex: '^ABC', $options: 'i' } },
      { sort: { _id: 1 } },
    ).toArray();
    const membershipPatterns = await collection.find(
      { sku: { $in: [/^abc/i, /^xyz/] } },
      { sort: { _id: 1 } },
    ).toArray();

    expect(stringPattern.map(recipe => recipe._id)).toEqual(['bravo', 'charlie', 'delta']);
    expect(directPattern.map(recipe => recipe._id)).toEqual(['alpha', 'bravo', 'delta', 'golf']);
    expect(optionPattern.map(recipe => recipe._id)).toEqual(['alpha', 'bravo', 'delta', 'golf']);
    expect(membershipPatterns.map(recipe => recipe._id)).toEqual([
      'alpha',
      'bravo',
      'charlie',
      'delta',
      'golf',
    ]);
  });

  it('supports multiline, dotAll, extended, and inline case options', async () => {
    const multiline = await collection.find({
      notes: { $regex: '^Second', $options: 'm' },
    }).toArray();
    const dotAll = await collection.find({
      notes: { $regex: 'First.*Second', $options: 's' },
    }).toArray();
    const extended = await collection.find({
      sku: { $regex: 'abc #category code\n123 #item number', $options: 'x' },
    }).toArray();
    const inlineCase = await collection.find(
      { sku: { $regex: '(?i)a(?-i)bc' } },
      { sort: { _id: 1 } },
    ).toArray();

    expect(multiline.map(recipe => recipe._id)).toEqual(['alpha']);
    expect(dotAll.map(recipe => recipe._id)).toEqual(['alpha']);
    expect(extended.map(recipe => recipe._id)).toEqual(['alpha']);
    expect(inlineCase.map(recipe => recipe._id)).toEqual(['alpha', 'bravo', 'delta']);
  });

  it('matches array strings while excluding non-strings, missing fields, and nested arrays', async () => {
    const arrayStrings = await collection.find(
      { tags: { $regex: /^vegan$/i } },
      { sort: { _id: 1 } },
    ).toArray();
    const stringsOnly = await collection.find(
      { sku: { $regex: '^a' } },
      { sort: { _id: 1 } },
    ).toArray();
    const nestedArrays = await collection.find({ tags: { $regex: /soup/ } }).toArray();

    expect(arrayStrings.map(recipe => recipe._id)).toEqual(['alpha', 'bravo']);
    expect(stringsOnly.map(recipe => recipe._id)).toEqual(['alpha', 'bravo']);
    expect(nestedArrays).toEqual([]);
  });

  it('composes with $nin and $not, including non-matches for $not', async () => {
    const excluded = await collection.find(
      { sku: { $regex: '789$', $nin: ['abc789'] } },
      { sort: { _id: 1 } },
    ).toArray();
    const negatedExpression = await collection.find(
      { sku: { $not: { $regex: '^abc' } } },
      { sort: { _id: 1 } },
    ).toArray();
    const negatedObject = await collection.find(
      { sku: { $not: /^abc/ } },
      { sort: { _id: 1 } },
    ).toArray();
    const noMatches = await collection.find({ sku: { $regex: '^z+$' } }).toArray();

    expect(excluded.map(recipe => recipe._id)).toEqual(['charlie', 'delta']);
    const expectedNegated = ['charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel'];
    expect(negatedExpression.map(recipe => recipe._id)).toEqual(expectedNegated);
    expect(negatedObject.map(recipe => recipe._id)).toEqual(expectedNegated);
    expect(noMatches).toEqual([]);
  });

  it.each([
    [
      'regular expression expression inside $in',
      { sku: { $in: [{ $regex: '^abc' }] } },
      2,
      'cannot nest $ under $in',
    ],
    [
      'unsupported global option',
      { sku: { $regex: 'abc', $options: 'g' } },
      51108,
      'invalid flag in regex options: g',
    ],
    [
      '$options without $regex',
      { sku: { $options: 'i' } },
      2,
      '$options needs a $regex',
    ],
    [
      'invalid regular expression',
      { sku: { $regex: '[' } },
      51091,
      'Regular expression is invalid',
    ],
    [
      'invalid regular expression operand',
      { sku: { $regex: 4 } },
      2,
      '$regex has to be a string',
    ],
  ] as const)('rejects %s', async (_label, filter, code, message) => {
    const operation = collection.find(filter).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code,
      message: expect.stringContaining(message),
    });
  });

  it('uses an indexed equality prefix with sort and limit before post-load matching', async () => {
    await collection.createIndex({ category: 1, rank: 1 });
    s3sim.clearLogs();

    const result = await collection.find(
      {
        category: 'bakery',
        sku: { $regex: '^ab', $options: 'i' },
      },
      {
        sort: { rank: 1 },
        limit: 1,
        explain: 'executionStats',
      },
    );

    expect(result.result?.map(recipe => recipe._id)).toEqual(['bravo']);
    expect(result.executionStats?.stage).toBe('INDEX_LOOKUP');
    expect(result.executionStats?.documentsLoaded).toBeLessThanOrEqual(3);
    expect(result.executionStats?.expressionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({
        field: 'sku',
        operator: '$regex',
        implemented: true,
        appliedAt: 'postLoad',
      }),
    ]));
    const documentGets = s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    );
    expect(documentGets.length).toBeGreaterThan(0);
    expect(documentGets.length).toBeLessThanOrEqual(3);
  });
});
