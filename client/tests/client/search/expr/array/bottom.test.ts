import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';

describe('$bottom query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('bottom-expression'); });
  afterEach(async () => { await fixture.client.close(); });

  it('selects the last element according to sort order', async () => {
    const ascending = await fixture.collection.find({
      $expr: { $eq: [{ $bottom: { input: '$scores', sortBy: 1 } }, 95] },
    }).toArray();
    const descending = await fixture.collection.find({
      $expr: { $eq: [{ $bottom: { input: '$scores', sortBy: -1 } }, 61] },
    }).toArray();
    expect(ascending.map(doc => doc._id)).toEqual(['r1']);
    expect(descending.map(doc => doc._id)).toEqual(['r1']);
  });

  it('returns null for an empty array', async () => {
    const found = await fixture.collection.find({
      $expr: { $eq: [{ $bottom: { input: { $literal: [] }, sortBy: 1 } }, null] },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it('sorts arrays of objects by multiple fields', async () => {
    const found = await fixture.collection.find({
      $expr: {
        $eq: [
          { $bottom: { input: [{ k: 2, t: 1 }, { k: 1, t: 8 }, { k: 2, t: 3 }], sortBy: { k: 1, t: 1 } } },
          { k: 2, t: 3 },
        ],
      },
    }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it('rejects a non-array input', async () => {
    const operation = fixture.collection.find({
      $expr: { $bottom: { input: 5, sortBy: 1 } },
    }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({
      code: 721217,
      message: expect.stringContaining('must be an array'),
    });
  });
});
