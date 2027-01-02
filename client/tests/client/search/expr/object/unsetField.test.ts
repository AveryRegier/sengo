import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../../../src/client/client';
import type { SengoCollection } from '../../../../../src/client/collection';
import { MongoServerError } from '../../../../../src/errors';
import { S3BucketSimulator } from '../../../../repository/s3/S3BucketSimulator';

type CatalogEntry = {
  _id: string;
  category: string;
  rank: number;
  details?: Record<string, unknown> | null;
};

const original = {
  name: 'cedar',
  shared: 'first',
  'name.short': 'C',
  '$fee': 4,
  nameNested: { short: 'nested' },
};

describe('$unsetField query expression', () => {
  let client: SengoClient;
  let collection: SengoCollection<CatalogEntry>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    s3sim = new S3BucketSimulator();
    client = new SengoClient();
    collection = client.db('s3').collection<CatalogEntry>('unset-field-catalog');
    s3sim.attach(collection);
    await collection.insertMany([
      { _id: 'a', category: 'sample', rank: 3, details: original },
      { _id: 'b', category: 'sample', rank: 2, details: { name: 'maple', shared: 'only' } },
      { _id: 'c', category: 'sample', rank: 1, details: {} },
      { _id: 'd', category: 'sample', rank: 0, details: null },
      { _id: 'e', category: 'other', rank: 4 },
    ]);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it.each([
    ['ordinary field', { field: 'shared', input: '$details' },
      { name: 'cedar', 'name.short': 'C', '$fee': 4, nameNested: { short: 'nested' } }],
    ['absent field', { field: 'absent', input: '$details' }, original],
    ['dotted field', { field: 'name.short', input: '$details' },
      { name: 'cedar', shared: 'first', '$fee': 4, nameNested: { short: 'nested' } }],
    ['non-traversed dotted field', { field: 'nameNested.short', input: '$details' }, original],
    ['dollar-prefixed field', { field: { $literal: '$fee' }, input: '$details' },
      { name: 'cedar', shared: 'first', 'name.short': 'C', nameNested: { short: 'nested' } }],
    ['empty field name', { field: '', input: { $literal: { '': 1, x: 2 } } }, { x: 2 }],
    ['empty object', { field: 'x', input: { $literal: {} } }, {}],
    ['nested input', { field: 'short', input: '$details.nameNested' }, {}],
    ['null input', { field: 'x', input: null }, null],
    ['missing input value', { field: 'x', input: '$missing' }, null],
  ])('projects result for %s without modifying source', async (_label, operand, expected) => {
    const projected = await collection.find(
      { _id: 'a' },
      { projection: { _id: 0, result: { $unsetField: operand } } },
    ).toArray();
    expect(projected).toEqual([{ result: expected }]);
    expect((await collection.findOne({ _id: 'a' }))?.details).toEqual(original);
  });

  it('uses the result in filters and distinguishes no matches', async () => {
    const found = await collection.find({
      $expr: {
        $eq: [
          { $unsetField: { field: 'shared', input: '$details' } },
          { $literal: { name: 'cedar', 'name.short': 'C', '$fee': 4, nameNested: { short: 'nested' } } },
        ],
      },
    }).toArray();
    const absent = await collection.find({
      $expr: {
        $eq: [
          { $unsetField: { field: 'name', input: '$details' } },
          { $literal: { wrong: 1 } },
        ],
      },
    }).toArray();
    expect(found.map(entry => entry._id)).toEqual(['a']);
    expect(absent).toEqual([]);
  });

  it('returns null for null and missing document fields', async () => {
    const found = await collection.find({
      $expr: { $eq: [{ $unsetField: { field: 'x', input: '$details' } }, null] },
    }, { sort: { _id: 1 } }).toArray();
    expect(found.map(entry => entry._id)).toEqual(['d', 'e']);
  });

  it.each([
    ['scalar input', { field: 'x', input: 7 }, 4161105, "requires 'input' to evaluate to type Object"],
    ['array input', { field: 'x', input: [1, 2] }, 4161105, "requires 'input' to evaluate to type Object"],
    ['numeric field', { field: 7, input: '$details' }, 4161107, "requires 'field' to evaluate to type String"],
    ['null field', { field: null, input: '$details' }, 4161107, "requires 'field' to evaluate to type String"],
    ['field path', { field: '$category', input: '$details' }, 4161108, 'field path reference'],
    ['nonconstant expression', { field: { $concat: ['sha', 'red'] }, input: '$details' },
      4161106, "requires 'field' to evaluate to a constant"],
    ['missing field', { input: '$details' }, 4161102, "requires 'field' to be specified"],
    ['missing input', { field: 'name' }, 4161109, "requires 'input' to be specified"],
    ['extra argument', { field: 'name', input: '$details', value: 1 }, 4161101, 'unknown argument'],
    ['shorthand argument', 'name', 4161100, 'only supports an object'],
  ])('rejects %s', async (_label, operand, code, message) => {
    const operation = collection.find(
      { _id: 'a' },
      { projection: { _id: 0, result: { $unsetField: operand } } },
    ).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code, message: expect.stringContaining(message) });
  });

  it('preserves indexed sorting and limit with a residual expression', async () => {
    await collection.createIndex({ category: 1, rank: 1 });
    s3sim.clearLogs();
    const explain = await collection.find({
      category: 'sample',
      $expr: {
        $eq: [
          { $unsetField: { field: 'shared', input: '$details' } },
          { $literal: { name: 'cedar', 'name.short': 'C', '$fee': 4, nameNested: { short: 'nested' } } },
        ],
      },
    }, { sort: { rank: -1 }, limit: 1, explain: 'executionStats' });

    expect(explain.result?.map(entry => entry._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(s3sim.getDocumentGets()).toHaveLength(1);
  });
});
