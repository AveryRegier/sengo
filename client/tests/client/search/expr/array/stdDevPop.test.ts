import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';

describe('$stdDevPop query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('std-dev-pop-expression'); });
  afterEach(async () => { await fixture.client.close(); });
  it('returns population standard deviation in $expr and projection', async () => {
    const projected = await fixture.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $stdDevPop: '$scores' } } }).toArray();
    const filtered = await fixture.collection.find({ $expr: { $gt: [{ $stdDevPop: '$scores' }, 12] } }).toArray();
    expect(projected[0]?.result).toBeCloseTo(12.84678948220138, 12);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it('handles a single numeric value, mixed inputs, and empty arrays', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $and: [
          { $eq: [{ $stdDevPop: { $literal: [4] } }, 0] },
          { $eq: [{ $stdDevPop: { $literal: [2, 'x', null, 8] } }, 3] },
          { $eq: [{ $stdDevPop: { $literal: [] } }, null] },
        ],
      },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });
});
