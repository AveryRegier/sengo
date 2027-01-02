import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';

describe('$percentile find-context scope', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('percentile-expression'); });
  afterEach(async () => { await fixture.client.close(); });

  it('does not apply accumulator form in $expr or projection', async () => {
    await expect(fixture.collection.find({
      $expr: { $eq: [{ $percentile: { input: '$scores', p: [0.5], method: 'approximate' } }, [88]] } as any,
    }).toArray()).rejects.toBeInstanceOf(MongoServerError);
    await expect(fixture.collection.find({ _id: 'r1' }, {
      projection: { result: { $percentile: { input: '$scores', p: [0.5], method: 'approximate' } } },
    } as any).toArray()).rejects.toBeInstanceOf(MongoServerError);
  });
});
