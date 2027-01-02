import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';

describe('$bottom find-context scope', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('bottom-expression'); });
  afterEach(async () => { await fixture.client.close(); });

  it('does not apply pipeline accumulator form in $expr or projection', async () => {
    await expect(fixture.collection.find({
      $expr: { $eq: [{ $bottom: { n: 1, sortBy: { score: 1 }, output: '$name' } }, 'Cafe Aurora'] } as any,
    }).toArray()).rejects.toBeInstanceOf(MongoServerError);

    await expect(fixture.collection.find({ _id: 'r1' }, {
      projection: { result: { $bottom: { n: 1, sortBy: { score: 1 }, output: '$name' } } },
    } as any).toArray()).rejects.toBeInstanceOf(MongoServerError);
  });
});
