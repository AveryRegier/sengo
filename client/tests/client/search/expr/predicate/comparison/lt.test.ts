import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { LtOperator } from '../../../../../../src/client/search/expr/predicate/comparison/lt';
import {
  createBooleanFixture,
  type BooleanFixture,
} from '../../boolean-setup';

describe('LtOperator', () => {
  const op = new LtOperator();

  it('matches less-than', () => {
    expect(op.match(1, 3)).toBe(true);
  });

  it('compares for index usage', () => {
    expect(op.compare(2, 5)).toBe(true);
  });

  it('evaluates expression less-than', () => {
    expect(op.expression(1, 2)).toBe(true);
  });
});

describe('$lt query operator', () => {
  let fixture: BooleanFixture;

  beforeEach(async () => {
    fixture = await createBooleanFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('uses type bracketing and traverses arrays', async () => {
    const shipments = await fixture.collection.find({
      weight: { $lt: 5 },
    }).toArray();

    expect(shipments.map(shipment => shipment._id).sort()).toEqual(['a', 'g', 'i']);
  });
});
