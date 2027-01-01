import {
  Decimal128,
  Double,
  Int32,
  Long,
  ObjectId,
} from 'bson';
import { describe, expect, it } from 'vitest';
import {
  bsonValueCompare,
  bsonValueIdentityKey,
  bsonValueEquals,
  bsonValueKey,
  normalizeSengoId,
  uniqueBsonValues,
} from '../../src/util/bsonValue';

describe('BSON value semantics', () => {
  it('compares all BSON numeric representations by numeric value', () => {
    const values = [
      1,
      new Int32(1),
      new Long(0, 0, true),
      new Double(1),
      Decimal128.fromString('1.00'),
    ];

    for (const value of values.slice(0, 2)) {
      expect(bsonValueEquals(value, new Long(1, 0))).toBe(true);
      expect(bsonValueCompare(value, new Long(1, 0))).toBe(0);
      expect(bsonValueKey(value)).toBe(bsonValueKey(new Long(1, 0)));
    }
    expect(bsonValueEquals(values[2], 0)).toBe(true);
    expect(bsonValueEquals(values[3], new Int32(1))).toBe(true);
    expect(bsonValueEquals(values[4], 1)).toBe(true);
  });

  it('keeps BSON types, objects, arrays, and identifiers distinct', () => {
    const id = new ObjectId('66c000000000000000000000');

    expect(bsonValueEquals(1, '1')).toBe(false);
    expect(bsonValueEquals([1, 2], [2, 1])).toBe(false);
    expect(bsonValueEquals(
      { region: 'north', zone: 1 },
      { zone: 1, region: 'north' },
    )).toBe(false);
    expect(bsonValueEquals(
      id,
      new ObjectId('66c000000000000000000000'),
    )).toBe(true);
  });

  it('orders nested BSON values consistently', () => {
    expect(bsonValueCompare(3.5, 15)).toBeLessThan(0);
    expect(bsonValueCompare([1, 2], [1, 3])).toBeLessThan(0);
    expect(bsonValueCompare({ a: 1 }, { a: 2 })).toBeLessThan(0);
    expect(bsonValueCompare(
      new Date('2025-01-01T00:00:00Z'),
      new Date('2025-01-02T00:00:00Z'),
    )).toBeLessThan(0);
    expect(bsonValueCompare(4, '4')).toBeLessThan(0);
  });

  it('treats ObjectId and matching hexadecimal strings as one Sengo reference', () => {
    const id = new ObjectId('66c000000000000000000000');

    expect(bsonValueEquals(id, id.toHexString())).toBe(true);
    expect(bsonValueCompare(id, id.toHexString())).toBe(0);
    expect(bsonValueKey(id)).not.toBe(bsonValueKey(id.toHexString()));
    expect(bsonValueIdentityKey(id)).toBe(
      bsonValueIdentityKey(id.toHexString()),
    );
    expect(normalizeSengoId(id)).toBe(id.toHexString());
    expect(normalizeSengoId(7)).toBe('7');
    expect(bsonValueEquals(id, id.toHexString().toUpperCase())).toBe(true);
    expect(bsonValueEquals(id, 1)).toBe(false);
    expect(bsonValueEquals(id, { value: id.toHexString() })).toBe(false);
  });

  it('deduplicates values with the same BSON semantics', () => {
    expect(uniqueBsonValues([
      1,
      new Int32(1),
      new Date('2025-01-01T00:00:00Z'),
      new Date('2025-01-01T00:00:00Z'),
    ])).toHaveLength(2);
  });
});
