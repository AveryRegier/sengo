import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';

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

  it('ignores nulls, returns null for empty arrays, and does not traverse list operands', async () => {
    const mixed = await fixture.collection.find({
      $expr: { $eq: [{ $min: { $literal: [null, 2, 8] } }, 2] },
    }).toArray();
    const empty = await fixture.collection.find({
      $expr: { $eq: [{ $min: { $literal: [] } }, null] },
    }).toArray();
    const list = await fixture.collection.find({
      $expr: { $eq: [{ $min: ['$scores', 10] }, 10] },
    }).toArray();
    expect(mixed.map(doc => doc._id)).toEqual(['r1', 'r2']);
    expect(empty.map(doc => doc._id)).toEqual(['r1', 'r2']);
    expect(list.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });
});
