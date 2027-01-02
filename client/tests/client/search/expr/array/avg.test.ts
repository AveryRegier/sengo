import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';

describe('$avg query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('avg-expression'); });
  afterEach(async () => { await fixture.client.close(); });
  it('averages numeric array values in $expr and projection', async () => {
    const projected = await fixture.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $avg: '$scores' } } }).toArray();
    const filtered = await fixture.collection.find({ $expr: { $eq: [{ $avg: '$scores' }, 81.4] } }).toArray();
    expect(projected).toEqual([{ result: 81.4 }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it('ignores non-numeric values in an array and does not traverse list operands', async () => {
    const mixed = await fixture.collection.find({
      $expr: { $eq: [{ $avg: { $literal: [2, 'x', null, 8] } }, 5] },
    }).toArray();
    const list = await fixture.collection.find({
      $expr: { $eq: [{ $avg: ['$scores', 10, 20] }, 15] },
    }).toArray();
    expect(mixed.map(doc => doc._id)).toEqual(['r1', 'r2']);
    expect(list.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it('returns null for an empty array or missing field', async () => {
    const empty = await fixture.collection.find({
      $expr: { $eq: [{ $avg: { $literal: [] } }, null] },
    }).toArray();
    const missing = await fixture.collection.find({
      $expr: { $eq: [{ $avg: '$missing' }, null] },
    }).toArray();
    expect(empty.map(doc => doc._id)).toEqual(['r1', 'r2']);
    expect(missing.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });

  it('uses an indexed companion filter with sort and limit', async () => {
    await fixture.collection.createIndex({ name: 1, pieces: 1 });
    fixture.s3sim.clearLogs();
    const found = await fixture.collection.find({
      name: 'Cafe Aurora',
      $expr: { $gt: [{ $avg: '$scores' }, 80] },
    }, { sort: { pieces: -1 }, limit: 1 }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1']);
    expect(fixture.s3sim.getDocumentGets()).toHaveLength(1);
  });
});
