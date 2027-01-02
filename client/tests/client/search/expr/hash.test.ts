import { Binary } from 'bson';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';

describe('$hash query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('hash-expression'); });
  afterEach(async () => { await fixture.client.close(); });
  it('returns binary sha256 hash in projection and $expr', async () => {
    const projected = await fixture.collection.find({ _id: 'r1' }, {
      projection: { _id: 0, result: { $hash: { input: '$name', algorithm: 'sha256' } } },
    }).toArray();
    const filtered = await fixture.collection.find({
      $expr: { $eq: [{ $type: { $hash: { input: '$name', algorithm: 'sha256' } } }, 'binData'] },
    }).toArray();
    expect(projected[0]?.result).toBeInstanceOf(Binary);
    expect(filtered.map(doc => doc._id)).toEqual(['r1', 'r2']);
  });
});
