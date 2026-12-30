import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createArithmeticFixture,
  type ArithmeticFixture,
} from './setup';

describe('$divide query expression', () => {
  let fixture: ArithmeticFixture;

  beforeEach(async () => {
    fixture = await createArithmeticFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('divides the first numeric operand by the second', async () => {
    const found = await fixture.collection.find({
      $expr: { $gt: [{ $divide: ['$score', '$divisor'] }, 3.5] },
    }, { sort: { _id: 1 } }).toArray();

    expect(found.map(batch => batch._id)).toEqual(['batch-a', 'batch-b']);
  });

  it('returns null for null or missing operands', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $divide: ['$score', '$optional'] }, null] },
    }, { sort: { _id: 1 } }).toArray();

    expect(found.map(batch => batch._id)).toEqual([
      'batch-a',
      'batch-b',
      'batch-c',
    ]);
  });

  it('preserves indexed sort and limit performance around post-load filtering', async () => {
    await fixture.collection.createIndex({ category: 1, score: 1 });
    fixture.s3sim.clearLogs();

    const explain = await fixture.collection.find({
      category: 'dinner',
      $expr: {
        $gt: [
          { $divide: [{ $add: ['$score', '$bonus'] }, '$divisor'] },
          4.5,
        ],
      },
    }, {
      sort: { score: -1 },
      limit: 1,
      explain: 'executionStats',
    });

    expect(explain.result?.map(batch => batch._id)).toEqual(['batch-b']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(explain.executionStats?.expressionStats).toEqual(expect.arrayContaining([
      expect.objectContaining({
        field: '$expr',
        operator: '$expr',
        implemented: true,
        appliedAt: 'postLoad',
      }),
    ]));
    expect(fixture.s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });

  it.each([
    ['wrong arity', { $divide: ['$score'] }, 16020],
    ['zero divisor', { $divide: ['$score', 0] }, 2],
    ['non-numeric operand', { $divide: ['$score', 'invalid'] }, 14],
  ])('rejects %s', async (_label, expression, code) => {
    const operation = fixture.collection.find({ $expr: expression }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code });
  });
});
