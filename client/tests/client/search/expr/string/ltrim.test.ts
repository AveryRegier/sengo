import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { MongoServerError } from '../../../../../src/errors';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id: string;
  category: string;
  description: string;
  label: string;
  score: number;
  trimChars?: string | null;
  nullable?: string | null;
  quantity?: number;
};

describe('$ltrim query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<Recipe>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<Recipe>('ltrim-recipes');
    (collection.store as any).s3 = { send: s3sim.handleCommand.bind(s3sim) };

    await collection.insertMany([
      {
        _id: 'r1',
        category: 'dinner',
        description: '  \n Cedar Risotto \t ',
        label: 'ggggoodbyeeeee',
        score: 20,
        trimChars: ' gd',
        nullable: null,
        quantity: 7,
      },
      {
        _id: 'r2',
        category: 'dinner',
        description: '\0\u000B SOUP \u00A0',
        label: '   soup',
        score: 10,
      },
      {
        _id: 'r3',
        category: 'lunch',
        description: '',
        label: '',
        score: 30,
        trimChars: '',
      },
    ]);

    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('trims default whitespace only from the beginning', async () => {
    const field = await collection.find({
      $expr: {
        $eq: [
          { $ltrim: { input: '$description' } },
          'Cedar Risotto \t ',
        ],
      },
    }).toArray();
    const literal = await collection.find({
      $expr: {
        $eq: [
          { $ltrim: { input: '\u1680\u2000dish\u200A\u00A0' } },
          'dish\u200A\u00A0',
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(field.map(recipe => recipe._id)).toEqual(['r1']);
    expect(literal.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3']);
  });

  it('treats chars as a set of UTF code points at the left edge', async () => {
    const fields = await collection.find({
      $expr: {
        $eq: [
          { $ltrim: { input: '$label', chars: '$trimChars' } },
          'oodbyeeeee',
        ],
      },
    }).toArray();
    const literal = await collection.find({
      $expr: {
        $eq: [
          { $ltrim: { input: 'abXYZba', chars: 'ab' } },
          'XYZba',
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(fields.map(recipe => recipe._id)).toEqual(['r1']);
    expect(literal.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3']);
  });

  it('does not trim whitespace unless whitespace is included in chars', async () => {
    const found = await collection.find({
      $expr: {
        $eq: [
          {
            $ltrim: {
              input: ' ggggoodbyeeeee',
              chars: 'ge',
            },
          },
          ' ggggoodbyeeeee',
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(found.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3']);
  });

  it('accepts nested input expressions and an empty chars value', async () => {
    const nested = await collection.find({
      $expr: {
        $eq: [
          {
            $ltrim: {
              input: { $concat: ['  ', '$label', '  '] },
            },
          },
          'ggggoodbyeeeee  ',
        ],
      },
    }).toArray();
    const emptyChars = await collection.find({
      $expr: {
        $eq: [
          { $ltrim: { input: '$description', chars: '' } },
          '',
        ],
      },
    }).toArray();

    expect(nested.map(recipe => recipe._id)).toEqual(['r1']);
    expect(emptyChars.map(recipe => recipe._id)).toEqual(['r3']);
  });

  it('returns null for null or missing input and chars', async () => {
    const nullInput = await collection.find({
      $expr: { $eq: [{ $ltrim: { input: null } }, null] },
    }, { sort: { _id: 1 } }).toArray();
    const missingInput = await collection.find({
      $expr: { $eq: [{ $ltrim: { input: '$missing' } }, null] },
    }, { sort: { _id: 1 } }).toArray();
    const nullChars = await collection.find({
      $expr: {
        $eq: [
          { $ltrim: { input: '$description', chars: null } },
          null,
        ],
      },
    }, { sort: { _id: 1 } }).toArray();
    const missingChars = await collection.find({
      $expr: {
        $eq: [
          { $ltrim: { input: '$description', chars: '$missingChars' } },
          null,
        ],
      },
    }, { sort: { _id: 1 } }).toArray();

    expect(nullInput.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3']);
    expect(missingInput.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3']);
    expect(nullChars.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3']);
    expect(missingChars.map(recipe => recipe._id)).toEqual(['r1', 'r2', 'r3']);
  });

  it.each([
    [
      'numeric input',
      { $ltrim: { input: 7 } },
      50699,
      'requires its input to be a string',
    ],
    [
      'array input',
      { $ltrim: { input: ['$description'] } },
      50699,
      'requires its input to be a string',
    ],
    [
      'numeric chars',
      { $ltrim: { input: ' x ', chars: 1 } },
      50700,
      "requires 'chars' to be a string",
    ],
    [
      'missing input field',
      { $ltrim: {} },
      50695,
      "requires an 'input' field",
    ],
    [
      'non-object argument',
      { $ltrim: '$description' },
      50696,
      'only supports an object as an argument',
    ],
    [
      'unknown argument',
      { $ltrim: { input: '$description', other: 'x' } },
      50694,
      'found an unknown argument: other',
    ],
  ] as const)('rejects %s', async (_label, expression, code, message) => {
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
          { $ltrim: { input: '$description' } },
          'Cedar Risotto \t ',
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
