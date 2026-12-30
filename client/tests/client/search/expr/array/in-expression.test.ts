import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createArrayFixture,
  type ArrayFixture,
} from './priority-setup';

describe('$in expression operator', () => {
  let fixture: ArrayFixture;

  beforeEach(async () => {
    fixture = await createArrayFixture('in-expression-batches');
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('uses expression deep equality rather than query-predicate matching', async () => {
    const scalar = await fixture.collection.find({
      _id: 'a',
      $expr: { $in: [4, '$values'] },
    }).toArray();
    const nestedArray = await fixture.collection.find({
      $expr: { $in: [['a'], [['a']]] },
    }, { sort: { _id: 1 } }).toArray();
    const falseNestedArray = await fixture.collection.find({
      $expr: { $in: [['a'], ['a']] },
    }).toArray();
    const object = await fixture.collection.find({
      $expr: { $in: [{ x: [1] }, [{ x: [1] }]] },
    }, { sort: { _id: 1 } }).toArray();

    expect(scalar.map(doc => doc._id)).toEqual(['a']);
    expect(nestedArray).toHaveLength(5);
    expect(falseNestedArray).toEqual([]);
    expect(object).toHaveLength(5);
  });

  it('matches null as a normal value', async () => {
    const found = await fixture.collection.find({
      $expr: { $in: [null, [null, 'missing']] },
    }, { sort: { _id: 1 } }).toArray();

    expect(found).toHaveLength(5);
  });

  it.each([
    ['non-array second argument', { $in: [2, 2] }, 40081, 'requires an array as a second argument'],
    ['incorrect arity', { $in: [2] }, 16020, 'takes exactly 2 arguments'],
  ] as const)('rejects %s', async (_label, expression, code, message) => {
    const operation = fixture.collection.find({ $expr: expression } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code,
      message: expect.stringContaining(message),
    });
  });

  it('preserves indexed sort and limit performance', async () => {
    await fixture.collection.createIndex({ category: 1, rank: 1 });
    fixture.s3sim.clearLogs();

    const explain = await fixture.collection.find({
      category: 'sample',
      $expr: { $in: [4, '$values'] },
    }, { sort: { rank: -1 }, limit: 1, explain: 'executionStats' });

    expect(explain.result?.map(doc => doc._id)).toEqual(['a']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(fixture.s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
