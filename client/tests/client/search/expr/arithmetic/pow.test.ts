import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createArithmeticFixture,
  type ArithmeticFixture,
} from './setup';

describe('$pow query expression', () => {
  let fixture: ArithmeticFixture;

  beforeEach(async () => {
    fixture = await createArithmeticFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('raises a field value to the requested exponent', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $pow: ['$bonus', 2] }, 25] },
    }).toArray();

    expect(found.map(batch => batch._id)).toEqual(['batch-b']);
  });

  it('returns null for null or missing operands', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $pow: ['$optional', 2] }, null] },
    }, { sort: { _id: 1 } }).toArray();

    expect(found.map(batch => batch._id)).toEqual([
      'batch-a',
      'batch-b',
      'batch-c',
    ]);
  });

  it('returns NaN for invalid real-number domains', async () => {
    const projected = await fixture.collection.find(
      { _id: 'batch-a' },
      { projection: { _id: 0, result: { $pow: [-1, 0.5] } } },
    ).toArray();

    expect(projected).toHaveLength(1);
    expect(Number.isNaN(projected[0].result)).toBe(true);
  });

  it('preserves indexed sort and limit performance', async () => {
    await fixture.collection.createIndex({ category: 1, score: 1 });
    fixture.s3sim.clearLogs();

    const explain = await fixture.collection.find({
      category: 'dinner',
      $expr: { $gt: [{ $pow: ['$score', 2] }, 0] },
    }, { sort: { score: -1 }, limit: 1, explain: 'executionStats' });

    expect(explain.result?.map(batch => batch._id)).toEqual(['batch-b']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(fixture.s3sim.getDocumentGets()).toHaveLength(1);
  });

  it('rejects invalid operands and arity', async () => {
    for (const [expression, code] of [
      [{ $pow: ['invalid', 2] }, 28762],
      [{ $pow: [2] }, 16020],
    ] as const) {
      const operation = fixture.collection.find({ $expr: expression }).toArray();
      await expect(operation).rejects.toBeInstanceOf(MongoServerError);
      await expect(operation).rejects.toMatchObject({ code });
    }
  });
});
