import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { GtOperator } from '../../../../../../src/client/search/expr/predicate/comparison/gt';
import {
  createBooleanFixture,
  type BooleanFixture,
} from '../../boolean-setup';

describe('GtOperator', () => {
  const op = new GtOperator();

  it('matches greater-than', () => {
    expect(op.match(5, 3)).toBe(true);
  });

  it('compares for index usage', () => {
    expect(op.compare(10, 2)).toBe(true);
  });

  it('evaluates expression greater-than', () => {
    expect(op.expression(4, 1)).toBe(true);
  });
});

describe('$gt query operator', () => {
  let fixture: BooleanFixture;

  beforeEach(async () => {
    fixture = await createBooleanFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('uses type bracketing and traverses arrays', async () => {
    const shipments = await fixture.collection.find({
      weight: { $gt: 5 },
    }).toArray();

    expect(shipments.map(shipment => shipment._id).sort()).toEqual(['c', 'd', 'g']);
  });
});
