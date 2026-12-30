import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { LteOperator } from '../../../../../../src/client/search/expr/predicate/comparison/lte';
import {
  createBooleanFixture,
  type BooleanFixture,
} from '../../boolean-setup';

describe('LteOperator', () => {
  const op = new LteOperator();

  it('matches less-than-or-equal', () => {
    expect(op.match(2, 2)).toBe(true);
  });

  it('compares for index usage', () => {
    expect(op.compare(2, 2)).toBe(true);
  });

  it('evaluates expression less-than-or-equal', () => {
    expect(op.expression(1, 1)).toBe(true);
  });
});

describe('$lte query operator', () => {
  let fixture: BooleanFixture;

  beforeEach(async () => {
    fixture = await createBooleanFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('includes equal values with type bracketing and array traversal', async () => {
    const shipments = await fixture.collection.find({
      weight: { $lte: 5 },
    }).toArray();

    expect(shipments.map(shipment => shipment._id).sort()).toEqual(['a', 'b', 'g', 'i']);
  });
});
