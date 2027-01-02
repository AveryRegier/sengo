import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';

describe('$stdDevSamp query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('std-dev-samp-expression'); });
  afterEach(async () => { await fixture.client.close(); });
  it('returns sample standard deviation in $expr and projection', async () => {
    const projected = await fixture.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $stdDevSamp: '$scores' } } }).toArray();
    const filtered = await fixture.collection.find({ $expr: { $gt: [{ $stdDevSamp: '$scores' }, 14] } }).toArray();
    expect(projected[0]?.result).toBeCloseTo(14.363147287415806, 12);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
