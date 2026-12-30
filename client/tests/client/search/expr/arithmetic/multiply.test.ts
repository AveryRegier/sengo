import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createArithmeticFixture,
  type ArithmeticFixture,
} from './setup';

describe('$multiply query expression', () => {
  let fixture: ArithmeticFixture;

  beforeEach(async () => {
    fixture = await createArithmeticFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('multiplies field values', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $multiply: ['$score', '$divisor'] }, 60] },
    }).toArray();

    expect(found.map(batch => batch._id)).toEqual(['batch-b']);
  });

  it('returns null for null or missing operands', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $multiply: ['$score', '$optional'] }, null] },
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
      $expr: { $gt: [{ $multiply: ['$score', 1] }, 0] },
    }, { sort: { score: -1 }, limit: 1, explain: 'executionStats' });

    expect(explain.result?.map(batch => batch._id)).toEqual(['batch-b']);
    expect(explain.executionStats?.documentsLoaded).toBe(1);
    expect(fixture.s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });

  it('uses one as the identity and rejects non-numeric operands', async () => {
    const empty = await fixture.collection.find({
      $expr: { $eq: [{ $multiply: [] }, 1] },
    }, { sort: { _id: 1 } }).toArray();
    const operation = fixture.collection.find({
      $expr: { $multiply: ['$score', 'invalid'] },
    }).toArray();

    expect(empty.map(batch => batch._id)).toEqual([
      'batch-a',
      'batch-b',
      'batch-c',
    ]);
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 14 });
  });
});
