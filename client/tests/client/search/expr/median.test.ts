import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';

describe('$median find-context scope', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('median-expression'); });
  afterEach(async () => { await fixture.client.close(); });

  it('does not apply accumulator form in $expr or projection', async () => {
    await expect(fixture.collection.find({
      $expr: { $eq: [{ $median: { input: '$scores', method: 'approximate' } }, 88] } as any,
    }).toArray()).rejects.toBeInstanceOf(MongoServerError);
    await expect(fixture.collection.find({ _id: 'r1' }, {
      projection: { result: { $median: { input: '$scores', method: 'approximate' } } },
    } as any).toArray()).rejects.toBeInstanceOf(MongoServerError);
  });
});
