import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createArithmeticFixture,
  type ArithmeticFixture,
} from './setup';

describe('$trunc query expression', () => {
  let fixture: ArithmeticFixture;

  beforeEach(async () => {
    fixture = await createArithmeticFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('truncates a field value toward zero', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $trunc: '$bonus' }, -1] },
    }).toArray();

    expect(found.map(batch => batch._id)).toEqual(['batch-c']);
  });

  it('returns null for null or missing operands', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $trunc: ['$optional', 2] }, null] },
    }, { sort: { _id: 1 } }).toArray();

    expect(found.map(batch => batch._id)).toEqual([
      'batch-a',
      'batch-b',
      'batch-c',
    ]);
  });

  it('preserves indexed sort and limit performance', async () => {
    await fixture.collection.createIndex({ category: 1, score: 1 });
    fixture.s3sim.clearLogs();

    const explain = await fixture.collection.find({
      category: 'dinner',
      $expr: { $gte: [{ $trunc: ['$score', 0] }, 3] },
    }, { sort: { score: -1 }, limit: 1, explain: 'executionStats' });

    expect(explain.result?.map(batch => batch._id)).toEqual(['batch-b']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(fixture.s3sim.getDocumentGets()).toHaveLength(1);
  });

  it('rejects invalid operands', async () => {
    const operation = fixture.collection.find({
      $expr: { $trunc: ['invalid', 2] },
    }).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 51081 });
  });

  it('validates the decimal-place argument', async () => {
    for (const [place, code] of [
      ['2', 16004],
      [2.5, 51082],
      [-21, 51083],
      [101, 51083],
      [true, 16004],
    ] as const) {
      const operation = fixture.collection.find({
        $expr: { $trunc: ['$score', place] },
      }).toArray();
      await expect(operation).rejects.toBeInstanceOf(MongoServerError);
      await expect(operation).rejects.toMatchObject({ code });
    }
  });
});
