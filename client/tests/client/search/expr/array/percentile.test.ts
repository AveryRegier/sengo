import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';

describe('$percentile query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('percentile-expression'); });
  afterEach(async () => { await fixture.client.close(); });

  it('returns percentiles in the requested order', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $percentile: { input: '$scores', p: [1, 0, 0.5], method: 'approximate' } },
          [95, 61, 88],
        ],
      },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1']);
  });

  it('returns null entries for an empty input', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $percentile: { input: [], p: [0.5], method: 'approximate' } },
          [null],
        ],
      },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it('rejects percentiles outside the inclusive unit interval', async () => {
    const operation = fixture.collection.find({
      $expr: { $percentile: { input: '$scores', p: [1.1], method: 'approximate' } },
    }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 7750303,
      message: expect.stringContaining('array of numbers'),
    });
  });
});
