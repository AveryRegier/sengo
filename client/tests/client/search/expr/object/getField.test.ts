import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from '../compatibility-setup';

describe('$getField query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('get-field-expression'); });
  afterEach(async () => { await fixture.client.close(); });
  it('reads a named field from $$ROOT in $expr and projection', async () => {
    const projected = await fixture.collection.find({ _id: 'r1' }, { projection: { _id: 0, result: { $getField: { field: 'name', input: '$$ROOT' } } } }).toArray();
    const filtered = await fixture.collection.find({ $expr: { $eq: [{ $getField: { field: 'name', input: '$$ROOT' } }, 'Cafe Aurora'] } }).toArray();
    expect(projected).toEqual([{ result: 'Cafe Aurora' }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });

  it('supports shorthand, dynamic, dotted, and dollar-prefixed names', async () => {
    const found = await fixture.collection.find({ _id: 'r1', $expr: { $and: [
      { $eq: [{ $getField: 'name' }, 'Cafe Aurora'] },
      { $eq: [{ $getField: { field: '$name', input: { $literal: { 'Cafe Aurora': 8 } } } }, 8] },
      { $eq: [{ $getField: { field: 'a.b', input: { $literal: { 'a.b': 8, a: { b: 9 } } } } }, 8] },
      { $eq: [{ $getField: { field: { $literal: '$fee' }, input: { $literal: { '$fee': 4 } } } }, 4] },
      { $eq: [{ $getField: { field: 'a', input: null } }, null] },
    ] } }).toArray();
    expect(found.map(doc => doc._id)).toEqual(['r1']);
  });
});
