import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createArrayFixture,
  type ArrayFixture,
} from './priority-setup';

describe('$arrayToObject query expression', () => {
  let fixture: ArrayFixture;

  beforeEach(async () => {
    fixture = await createArrayFixture('array-to-object-batches');
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('converts key-value documents and two-element pairs', async () => {
    const documents = await fixture.collection.find({
      $expr: {
        $eq: [
          { $arrayToObject: '$pairs' },
          { item: 'tea', qty: 4 },
        ],
      },
    }).toArray();
    const arrays = await fixture.collection.find({
      $expr: {
        $eq: [
          { $arrayToObject: '$pairs' },
          { item: 'coffee', qty: 2 },
        ],
      },
    }).toArray();

    expect(documents.map(doc => doc._id)).toEqual(['a']);
    expect(arrays.map(doc => doc._id)).toEqual(['b']);
  });

  it('handles empty, null, and missing arrays', async () => {
    const empty = await fixture.collection.find({
      $expr: { $eq: [{ $arrayToObject: '$pairs' }, {}] },
    }).toArray();
    const nullOrMissing = await fixture.collection.find({
      $expr: { $eq: [{ $arrayToObject: '$pairs' }, null] },
    }, { sort: { _id: 1 } }).toArray();

    expect(empty.map(doc => doc._id)).toEqual(['c']);
    expect(nullOrMissing.map(doc => doc._id)).toEqual(['d', 'e']);
  });

  it('uses the last value for duplicate keys', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $arrayToObject: '$pairs' },
          { item: 'tea', qty: 4 },
        ],
      },
    }).toArray();

    expect(found.map(doc => doc._id)).toEqual(['a']);
  });

  it('rejects invalid array inputs and pair shapes', async () => {
    const scalar = fixture.collection.find({
      $expr: { $arrayToObject: 7 },
    }).toArray();

    await expect(scalar).rejects.toBeInstanceOf(MongoServerError);
    await expect(scalar).rejects.toMatchObject({
      code: 40386,
      message: expect.stringContaining('requires an array input'),
    });

    const malformed = fixture.collection.find({
      $expr: { $arrayToObject: '$badPairs' },
    }).toArray();
    await expect(malformed).rejects.toBeInstanceOf(MongoServerError);
    await expect(malformed).rejects.toMatchObject({
      code: 40397,
      message: expect.stringContaining('requires an array of size 2 arrays'),
    });
  });

  it('preserves indexed sort and limit performance', async () => {
    await fixture.collection.createIndex({ category: 1, rank: 1 });
    fixture.s3sim.clearLogs();

    const explain = await fixture.collection.find({
      category: 'sample',
      $expr: { $eq: [{ $arrayToObject: '$pairs' }, { item: 'tea', qty: 4 }] },
    }, { sort: { rank: -1 }, limit: 1, explain: 'executionStats' });

    expect(explain.result?.map(doc => doc._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(fixture.s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
