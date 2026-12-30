import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createArrayFixture,
  type ArrayFixture,
} from './priority-setup';

describe('$isArray query expression', () => {
  let fixture: ArrayFixture;

  beforeEach(async () => {
    fixture = await createArrayFixture('is-array-batches');
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('distinguishes arrays from scalars, null, and missing fields', async () => {
    const arrays = await fixture.collection.find({
      $expr: { $isArray: '$values' },
    }, { sort: { _id: 1 } }).toArray();
    const nonArrays = await fixture.collection.find({
      $expr: { $eq: [{ $isArray: '$values' }, false] },
    }, { sort: { _id: 1 } }).toArray();

    expect(arrays.map(doc => doc._id)).toEqual(['a', 'b', 'c']);
    expect(nonArrays.map(doc => doc._id)).toEqual(['d', 'e']);
  });

  it('handles direct and argument-array syntax', async () => {
    const direct = await fixture.collection.find({
      $expr: { $eq: [{ $isArray: 'hello' }, false] },
    }, { sort: { _id: 1 } }).toArray();
    const wrappedString = await fixture.collection.find({
      $expr: { $eq: [{ $isArray: ['hello'] }, false] },
    }, { sort: { _id: 1 } }).toArray();
    const wrappedArray = await fixture.collection.find({
      $expr: { $eq: [{ $isArray: [['hello']] }, true] },
    }, { sort: { _id: 1 } }).toArray();

    expect(direct).toHaveLength(5);
    expect(wrappedString).toHaveLength(5);
    expect(wrappedArray).toHaveLength(5);
  });

  it('rejects an empty argument list', async () => {
    const operation = fixture.collection.find({
      $expr: { $isArray: [] },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 16020,
      message: expect.stringContaining('takes exactly 1 arguments'),
    });
  });

  it('preserves indexed sort and limit performance', async () => {
    await fixture.collection.createIndex({ category: 1, rank: 1 });
    fixture.s3sim.clearLogs();

    const explain = await fixture.collection.find({
      category: 'sample',
      $expr: { $isArray: '$values' },
    }, { sort: { rank: -1 }, limit: 1, explain: 'executionStats' });

    expect(explain.result?.map(doc => doc._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(fixture.s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
