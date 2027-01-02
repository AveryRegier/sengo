import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';

describe('$avg query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('avg-expression'); });
  afterEach(async () => { await fixture.client.close(); });
  it('averages numeric array values in $expr and projection', async () => {
    const projected = await fixture.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $avg: '$scores' } } }).toArray();
    const filtered = await fixture.collection.find({ $expr: { $eq: [{ $avg: '$scores' }, 81.4] } }).toArray();
    expect(projected).toEqual([{ result: 81.4 }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
