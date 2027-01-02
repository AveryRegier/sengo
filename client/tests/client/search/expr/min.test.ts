import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';

describe('$min query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('min-expression'); });
  afterEach(async () => { await fixture.client.close(); });
  it('returns minimum array value in $expr and projection', async () => {
    const projected = await fixture.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $min: '$scores' } } }).toArray();
    const filtered = await fixture.collection.find({ $expr: { $eq: [{ $min: '$scores' }, 61] } }).toArray();
    expect(projected).toEqual([{ result: 61 }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
