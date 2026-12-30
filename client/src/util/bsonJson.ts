import { Binary, EJSON, UUID } from 'bson';

const singleValueEjsonKeys = new Set([
  '$binary',
  '$date',
  '$maxKey',
  '$minKey',
  '$numberDecimal',
  '$numberDouble',
  '$numberInt',
  '$numberLong',
  '$oid',
  '$regularExpression',
  '$symbol',
  '$timestamp',
  '$undefined',
]);

class BsonJsonCodec {
  serialize(value: unknown): string {
    return JSON.stringify(value, function (_key, currentValue) {
      const original = (this as Record<string, unknown>)[_key];
      if (
        original instanceof Date ||
        (
          original !== null &&
          typeof original === 'object' &&
          '_bsontype' in original
        )
      ) {
        return EJSON.serialize(original, { relaxed: false });
      }
      return currentValue;
    });
  }

  parse<T>(json: string): T {
    return this.deserializeJsonValue(JSON.parse(json)) as T;
  }

  containsBsonValue(value: unknown): boolean {
    if (value === null || typeof value !== 'object') return false;
    if ('_bsontype' in value || value instanceof Date) return true;
    if (Array.isArray(value)) {
      return value.some(item => this.containsBsonValue(item));
    }
    return Object.values(value).some(item => this.containsBsonValue(item));
  }

  private restoreUuidTypes(value: unknown): unknown {
    if (value instanceof UUID) return value;
    if (value instanceof Binary && value.sub_type === 4) {
      return UUID.createFromHexString(
        Buffer.from(value.value()).toString('hex'),
      );
    }
    if (Array.isArray(value)) {
      return value.map(item => this.restoreUuidTypes(item));
    }
    if (value !== null && typeof value === 'object') {
      if (
        '_bsontype' in value ||
        value instanceof Date
      ) {
        return value;
      }
      for (const [key, child] of Object.entries(value)) {
        (value as Record<string, unknown>)[key] = this.restoreUuidTypes(child);
      }
    }
    return value;
  }

  private deserializeJsonValue(value: unknown): unknown {
    if (this.isEjsonValue(value)) {
      return this.restoreUuidTypes(
        EJSON.deserialize(value, { relaxed: false }),
      );
    }
    if (Array.isArray(value)) {
      return value.map(item => this.deserializeJsonValue(item));
    }
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value).map(([key, child]) => [
          key,
          this.deserializeJsonValue(child),
        ]),
      );
    }
    return value;
  }

  private isEjsonValue(value: unknown): value is Record<string, unknown> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return false;
    }
    const keys = Object.keys(value);
    if (
      keys.length === 1 &&
      singleValueEjsonKeys.has(keys[0])
    ) {
      return true;
    }
    if (
      '$code' in value &&
      keys.every(key => key === '$code' || key === '$scope')
    ) {
      return true;
    }
    return '$ref' in value &&
      '$id' in value &&
      keys.every(key => key === '$ref' || key === '$id' || key === '$db');
  }
}

export const bsonJsonCodec = new BsonJsonCodec();
