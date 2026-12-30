import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { GteOperator } from '../../../../../../src/client/search/expr/predicate/comparison/gte';
import {
  createBooleanFixture,
  type BooleanFixture,
} from '../../boolean-setup';

describe('GteOperator', () => {
  const op = new GteOperator();

  it('matches greater-than-or-equal', () => {
    expect(op.match(5, 5)).toBe(true);
  });

  it('compares for index usage', () => {
    expect(op.compare(10, 10)).toBe(true);
  });

  it('evaluates expression greater-than-or-equal', () => {
    expect(op.expression(4, 4)).toBe(true);
  });
});

describe('$gte query operator', () => {
  let fixture: BooleanFixture;

  beforeEach(async () => {
    fixture = await createBooleanFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('includes equal values with type bracketing and array traversal', async () => {
    const shipments = await fixture.collection.find({
      weight: { $gte: 5 },
    }).toArray();

    expect(shipments.map(shipment => shipment._id).sort()).toEqual(['b', 'c', 'd', 'g']);
  });
});
