import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';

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

  it('ignores nulls, returns null for empty arrays, and does not traverse list operands', async () => {
    const mixed = await fixture.collection.find({
      $expr: { $eq: [{ $max: { $literal: [null, 2, 8] } }, 8] },
    }).toArray();
    const empty = await fixture.collection.find({
      $expr: { $eq: [{ $max: { $literal: [] } }, null] },
    }).toArray();
    const list = await fixture.collection.find({
      $expr: { $eq: [{ $max: ['$scores', 10] }, '$scores'] },
    }).toArray();
    expect(mixed.map(doc => doc._id)).toEqual(['r1', 'r2']);
    expect(empty.map(doc => doc._id)).toEqual(['r1', 'r2']);
    expect(list.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });
});
