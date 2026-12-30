import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createArrayFixture,
  type ArrayFixture,
} from './priority-setup';

describe('$objectToArray query expression', () => {
  let fixture: ArrayFixture;

  beforeEach(async () => {
    fixture = await createArrayFixture('object-to-array-batches');
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('converts only top-level fields to k-v documents', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $objectToArray: '$record' },
          [
            { k: 'item', v: 'tea' },
            { k: 'qty', v: 3 },
            { k: 'details', v: { unit: 'box' } },
          ],
        ],
      },
    }).toArray();

    expect(found.map(doc => doc._id)).toEqual(['a']);
  });

  it('handles empty, null, and missing objects', async () => {
    const empty = await fixture.collection.find({
      $expr: { $eq: [{ $objectToArray: '$record' }, []] },
    }).toArray();
    const nullOrMissing = await fixture.collection.find({
      $expr: { $eq: [{ $objectToArray: '$record' }, null] },
    }, { sort: { _id: 1 } }).toArray();

    expect(empty.map(doc => doc._id)).toEqual(['c']);
    expect(nullOrMissing.map(doc => doc._id)).toEqual(['d', 'e']);
  });

  it('rejects scalar and array inputs', async () => {
    const scalar = fixture.collection.find({
      $expr: { $objectToArray: 7 },
    }).toArray();

    await expect(scalar).rejects.toBeInstanceOf(MongoServerError);
    await expect(scalar).rejects.toMatchObject({
      code: 40390,
      message: expect.stringContaining('requires a document input'),
    });

    const array = fixture.collection.find({
      $expr: { $objectToArray: '$values' },
    }).toArray();
    await expect(array).rejects.toBeInstanceOf(MongoServerError);
    await expect(array).rejects.toMatchObject({
      code: 40390,
      message: expect.stringContaining('requires a document input'),
    });
  });

  it('preserves indexed sort and limit performance', async () => {
    await fixture.collection.createIndex({ category: 1, rank: 1 });
    fixture.s3sim.clearLogs();

    const explain = await fixture.collection.find({
      category: 'sample',
      $expr: {
        $eq: [
          { $objectToArray: '$record' },
          [
            { k: 'item', v: 'tea' },
            { k: 'qty', v: 3 },
            { k: 'details', v: { unit: 'box' } },
          ],
        ],
      },
    }, { sort: { rank: -1 }, limit: 1, explain: 'executionStats' });

    expect(explain.result?.map(doc => doc._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(fixture.s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
