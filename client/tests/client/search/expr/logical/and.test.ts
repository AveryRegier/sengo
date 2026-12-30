import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoServerError } from '../../../../../src/errors';
import {
  createBooleanFixture,
  type BooleanFixture,
} from '../boolean-setup';

describe('$and query operator', () => {
  let fixture: BooleanFixture;

  beforeEach(async () => {
    fixture = await createBooleanFixture();
  });

  afterEach(async () => {
    await fixture.client.close();
  });

  it('composes nested $and and $or clauses with strict comparison boundaries', async () => {
    const shipments = await fixture.collection.find({
      $and: [
        { lane: 'north' },
        { $or: [{ weight: { $lt: 4 } }, { weight: { $gt: 8 } }] },
      ],
    }).toArray();

    expect(shipments.map(shipment => shipment._id).sort()).toEqual(['a', 'd', 'i']);
  });

  it.each([
    ['empty', { $and: [] }],
    ['null operand', { $and: null }],
    ['null clause', { $and: [null] }],
  ] as const)('rejects %s operand', async (_label, filter) => {
    const operation = fixture.collection.find(filter as any).toArray();

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code: 2 });
  });

  it('limits an indexed comparison OR before loading documents', async () => {
    const ranked = fixture.client.db('s3').collection<{
      lane: string;
      weight: number;
      urgent: boolean;
    }>('ranked-shipments');
    (ranked.store as any).s3 = {
      send: fixture.s3sim.handleCommand.bind(fixture.s3sim),
    };
    await ranked.insertMany([
      { _id: 'n3', lane: 'north', weight: 3, urgent: true },
      { _id: 'n5', lane: 'north', weight: 5, urgent: true },
      { _id: 'n8', lane: 'north', weight: 8, urgent: true },
      { _id: 'n9', lane: 'north', weight: 9, urgent: true },
      { _id: 's2', lane: 'south', weight: 2, urgent: true },
    ]);
    await ranked.createIndex({ lane: 1, weight: 1 });
    fixture.s3sim.clearLogs();

    const shipments = await ranked.find({
      $and: [
        { lane: 'north' },
        { $or: [{ weight: { $lt: 4 } }, { weight: { $gte: 8 } }] },
      ],
    }, { sort: { weight: 1 }, limit: 1 }).toArray();

    expect(shipments.map(shipment => shipment._id)).toEqual(['n3']);
    expect(fixture.s3sim.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'),
    )).toHaveLength(1);
  });
});
