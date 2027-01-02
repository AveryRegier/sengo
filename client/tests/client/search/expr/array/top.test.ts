import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';

describe('$top query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('top-expression'); });
  afterEach(async () => { await fixture.client.close(); });

  it('selects the first element according to sort order', async () => {
    const ascending = await fixture.collection.find({
      $expr: { $eq: [{ $top: { input: '$scores', sortBy: 1 } }, 61] },
    }).toArray();
    const descending = await fixture.collection.find({
      $expr: { $eq: [{ $top: { input: '$scores', sortBy: -1 } }, 95] },
    }).toArray();
    expect(ascending.map(doc => doc._id)).toEqual(['r1']);
    expect(descending.map(doc => doc._id)).toEqual(['r1']);
  });

  it('returns null for an empty array', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $top: { input: { $literal: [] }, sortBy: 1 } }, null] },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it('sorts arrays of objects by multiple fields', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $top: { input: [{ k: 2, t: 1 }, { k: 1, t: 8 }, { k: 2, t: 3 }], sortBy: { k: 1, t: 1 } } },
          { k: 1, t: 8 },
        ],
      },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });
});
