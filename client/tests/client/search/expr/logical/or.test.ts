import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createBooleanFixture,
  type BooleanFixture,
} from '../boolean-setup';

describe('$or query operator', () => {
  let fixture: BooleanFixture;

  beforeEach(async () => {
    fixture = await createBooleanFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('composes nested $and and field-level $not clauses', async () => {
    const shipments = await fixture.collection.find({
      $or: [
        { lane: 'south', weight: { $not: { $gt: 7 } } },
        { $and: [{ lane: 'north' }, { weight: { $gte: 8 } }] },
      ],
    }).toArray();

    expect(shipments.map(shipment => shipment._id).sort()).toEqual(['c', 'd', 'e', 'g']);
  });

  it.each([
    ['empty', { $or: [] }],
    ['scalar', { $or: 'north' }],
    ['array clause', { $or: [[]] }],
  ] as const)('rejects %s operand', async (_label, filter) => {
    const operation = fixture.collection.find(filter as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 2 });
  });
});
