import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { NeOperator } from '../../../../../../src/client/search/expr/predicate/comparison/ne';
import {
  createBooleanFixture,
  type BooleanFixture,
} from '../../boolean-setup';

describe('NeOperator', () => {
  const op = new NeOperator();

  it('matches inequality', () => {
    expect(op.match(1, 2)).toBe(true);
  });

  it('compares for index usage', () => {
    expect(op.compare('a', 'b')).toBe(true);
  });

  it('evaluates expression inequality', () => {
    expect(op.expression('x', 'y')).toBe(true);
  });
});

describe('$ne query operator', () => {
  let fixture: BooleanFixture;

  beforeEach(async () => {
    fixture = await createBooleanFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('includes missing and differently typed values without coercion', async () => {
    const shipments = await fixture.collection.find({
      weight: { $ne: 3 },
    }).toArray();

    expect(shipments.map(shipment => shipment._id).sort()).toEqual([
      'b', 'c', 'd', 'e', 'f', 'g', 'h',
    ]);
  });
});
