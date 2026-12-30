import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createBooleanFixture,
  type BooleanFixture,
} from '../boolean-setup';

describe('$not query operator', () => {
  let fixture: BooleanFixture;

  beforeEach(async () => {
    fixture = await createBooleanFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it.each([
    ['$eq', { $eq: 3 }, ['b', 'c', 'd', 'e', 'f', 'g', 'h']],
    ['$ne', { $ne: 3 }, ['a', 'i']],
    ['$gt', { $gt: 5 }, ['a', 'b', 'e', 'f', 'h', 'i']],
    ['$gte', { $gte: 5 }, ['a', 'e', 'f', 'h', 'i']],
    ['$lt', { $lt: 5 }, ['b', 'c', 'd', 'e', 'f', 'h']],
    ['$lte', { $lte: 5 }, ['c', 'd', 'e', 'f', 'h']],
  ] as const)('inverts %s, including missing and mixed-type values', async (
    _operator,
    expression,
    expectedIds,
  ) => {
    const shipments = await fixture.collection.find({
      weight: { $not: expression },
    }).toArray();

    expect(shipments.map(shipment => shipment._id).sort()).toEqual(expectedIds);
  });

  it('rejects a scalar operand', async () => {
    const operation = fixture.collection.find({
      weight: { $not: 3 },
    } as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 2 });
  });

  it('retains sorted candidates until an indexed residual matches', async () => {
    const ranked = fixture.client.db('s3').collection<{
      lane: string;
      weight: number;
      urgent: boolean;
    }>('negated-ranked-shipments');
    (ranked.store as any).s3 = {
      send: fixture.s3sim.handleCommand.bind(fixture.s3sim),
    };
    await ranked.insertMany([
      { _id: 'n3', lane: 'north', weight: 3, urgent: true },
      { _id: 'n5', lane: 'north', weight: 5, urgent: true },
      { _id: 'n8', lane: 'north', weight: 8, urgent: true },
      { _id: 's2', lane: 'south', weight: 2, urgent: true },
    ]);
    await ranked.createIndex({ lane: 1, weight: 1 });
    fixture.s3sim.clearLogs();

    const shipments = await ranked.find({
      lane: 'north',
      weight: { $not: { $lt: 5 } },
    }, { sort: { weight: 1 }, limit: 1 }).toArray();

    expect(shipments.map(shipment => shipment._id)).toEqual(['n5']);
    expect(fixture.s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(2);
  });
});
