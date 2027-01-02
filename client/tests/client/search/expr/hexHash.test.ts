import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpressionFixture, type ExpressionFixture } from './compatibility-setup';

describe('$hexHash query expression', () => {
  let fixture: ExpressionFixture;
  beforeEach(async () => { fixture = await createExpressionFixture('hex-hash-expression'); });
  afterEach(async () => { await fixture.client.close(); });
  it('returns uppercase hexadecimal sha256 hash', async () => {
    const projected = await fixture.collection.find({ _id: 'r1' }, {
      projection: { _id: 0, result: { $hexHash: { input: '$name', algorithm: 'sha256' } } },
    }).toArray();
    const filtered = await fixture.collection.find({
      $expr: { $eq: [{ $hexHash: { input: '$name', algorithm: 'sha256' } }, '74E1F9F3AD4FD9AA5A32208FA67142ED25AB9F139483992434882BD9DF26B071'] },
    }).toArray();
    expect(projected).toEqual([{ result: '74E1F9F3AD4FD9AA5A32208FA67142ED25AB9F139483992434882BD9DF26B071' }]);
    expect(filtered.map(doc => doc._id)).toEqual(['r1']);
  });
});
