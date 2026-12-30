import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { EqOperator } from '../../../../../../src/client/search/expr/predicate/comparison/eq';
import {
  createBooleanFixture,
  type BooleanFixture,
} from '../../boolean-setup';

describe('EqOperator', () => {
  const op = new EqOperator();

  it('matches arrays by value', () => {
    expect(op.match(['a', 'b'], 'b')).toBe(true);
  });

  it('compares for index usage', () => {
    expect(op.compare(5, 5)).toBe(true);
  });

  it('evaluates expression equality', () => {
    expect(op.expression('x', 'x')).toBe(true);
  });
});

describe('$eq query operator', () => {
  let fixture: BooleanFixture;

  beforeEach(async () => {
    fixture = await createBooleanFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('matches scalar and array values without type coercion', async () => {
    const shipments = await fixture.collection.find({
      weight: { $eq: 3 },
    }).toArray();

    expect(shipments.map(shipment => shipment._id).sort()).toEqual(['a', 'i']);
  });
});
