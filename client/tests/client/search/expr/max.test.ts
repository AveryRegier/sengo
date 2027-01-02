import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';

describe('$max query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('max-expression'); });
  afterEach(async () => { await fixture.client.close(); });
  it('returns maximum array value in $expr and projection', async () => {
    const projected = await fixture.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $max: '$scores' } } }).toArray();
    const filtered = await fixture.collection.find({ $expr: { $eq: [{ $max: '$scores' }, 95] } }).toArray();
    expect(projected).toEqual([{ result: 95 }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
