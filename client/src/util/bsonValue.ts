import { isDeepStrictEqual } from 'node:util';

const numericBsonTypes = new Set([
  'Int32',
  'Long',
  'Double',
  'Decimal128',
]);

type NumericValue = {
  kind: 'finite';
  coefficient: bigint;
  scale: number;
} | {
  kind: 'nan';
  negative: false;
} | {
  kind: 'infinity';
  negative: boolean;
};

type BsonObject = {
  _bsontype?: string;
  equals?: (other: unknown) => boolean;
  toHexString?: () => string;
  toString?: () => string;
};

export function isNumericBsonValue(value: unknown): value is BsonObject & { _bsontype: string } {
  if (value === null || typeof value !== 'object') return false;
  const bsonType = (value as BsonObject)._bsontype;
  return typeof bsonType === 'string' && numericBsonTypes.has(bsonType);
}

export class BsonValueSemantics {
  equals(left: unknown, right: unknown): boolean {
    if (Object.is(left, right)) return true;
    if (left === null || right === null) return false;

    const leftSengoObjectId = sengoObjectIdHex(left);
    const rightSengoObjectId = sengoObjectIdHex(right);
    if (leftSengoObjectId !== undefined || rightSengoObjectId !== undefined) {
      return leftSengoObjectId !== undefined &&
        leftSengoObjectId === rightSengoObjectId;
    }

    const leftNumber = this.numericValue(left);
    const rightNumber = this.numericValue(right);
    if (leftNumber !== undefined || rightNumber !== undefined) {
      return leftNumber !== undefined &&
        rightNumber !== undefined &&
        this.compareNumeric(leftNumber, rightNumber) === 0;
    }

    if (left instanceof Date || right instanceof Date) {
      return left instanceof Date &&
        right instanceof Date &&
        left.getTime() === right.getTime();
    }

    if (Array.isArray(left) || Array.isArray(right)) {
      return Array.isArray(left) &&
        Array.isArray(right) &&
        left.length === right.length &&
        left.every((value, index) => this.equals(value, right[index]));
    }

    if (this.isPlainDocument(left) || this.isPlainDocument(right)) {
      if (!this.isPlainDocument(left) || !this.isPlainDocument(right)) {
        return false;
      }
      const leftKeys = Object.keys(left);
      const rightKeys = Object.keys(right);
      return leftKeys.length === rightKeys.length &&
        leftKeys.every((key, index) =>
          key === rightKeys[index] &&
          this.equals(left[key], right[key]),
        );
    }

    if (left instanceof RegExp || right instanceof RegExp) {
      return left instanceof RegExp &&
        right instanceof RegExp &&
        left.source === right.source &&
        left.flags === right.flags;
    }

    if (this.isBsonObject(left) || this.isBsonObject(right)) {
      return this.isBsonObject(left) &&
        this.isBsonObject(right) &&
        left._bsontype === right._bsontype &&
        (
          typeof left.equals === 'function'
            ? left.equals(right)
            : this.bsonText(left) === this.bsonText(right)
        );
    }

    return isDeepStrictEqual(left, right);
  }

  compare(left: unknown, right: unknown): number {
    if (this.equals(left, right)) return 0;

    const leftRank = this.typeRank(left);
    const rightRank = this.typeRank(right);
    if (leftRank !== rightRank) return leftRank - rightRank;

    const leftNumber = this.numericValue(left);
    const rightNumber = this.numericValue(right);
    if (leftNumber !== undefined && rightNumber !== undefined) {
      return this.compareNumeric(leftNumber, rightNumber);
    }

    if (left instanceof Date && right instanceof Date) {
      return this.comparePrimitive(left.getTime(), right.getTime());
    }

    if (Array.isArray(left) && Array.isArray(right)) {
      return this.compareSequences(left, right);
    }

    if (this.isPlainDocument(left) && this.isPlainDocument(right)) {
      return this.compareDocuments(left, right);
    }

    if (left === undefined || left === null) return 0;
    if (typeof left === 'boolean' && typeof right === 'boolean') {
      return this.comparePrimitive(left, right);
    }
    return this.comparePrimitive(this.comparisonText(left), this.comparisonText(right));
  }

  key(value: unknown): string {
    if (value === undefined || value === null) return 'null';

    const numeric = this.numericValue(value);
    if (numeric !== undefined) {
      return `number:${this.numericText(numeric)}`;
    }
    if (value instanceof Date) {
      return `date:${Number.isNaN(value.getTime()) ? 'invalid' : value.toISOString()}`;
    }
    if (typeof value === 'string') return `string:${JSON.stringify(value)}`;
    if (typeof value === 'boolean') return `boolean:${value}`;
    if (Array.isArray(value)) {
      return `array:[${value.map(item => JSON.stringify(this.key(item))).join(',')}]`;
    }
    if (value instanceof RegExp) {
      return `regexp:${JSON.stringify(value.source)}:${value.flags}`;
    }
    if (this.isPlainDocument(value)) {
      const fields = Object.entries(value).map(([key, child]) =>
        `${JSON.stringify(key)}:${JSON.stringify(this.key(child))}`,
      );
      return `object:{${fields.join(',')}}`;
    }
    if (this.isBsonObject(value)) {
      return `bson:${value._bsontype}:${this.bsonText(value)}`;
    }
    if (typeof value === 'bigint') return `number:${this.numericText(this.numericValue(value)!)}`;
    return `${typeof value}:${String(value)}`;
  }

  extreme(values: readonly unknown[], direction: 1 | -1): unknown {
    return values.reduce((selected, value) =>
      this.compare(value, selected) * direction < 0 ? value : selected,
    );
  }

  areComparable(left: unknown, right: unknown): boolean {
    return this.numericValue(left) !== undefined &&
        this.numericValue(right) !== undefined ||
      this.typeRank(left) === this.typeRank(right);
  }

  private compareDocuments(
    left: Record<string, unknown>,
    right: Record<string, unknown>,
  ): number {
    const leftEntries = Object.entries(left);
    const rightEntries = Object.entries(right);
    const commonLength = Math.min(leftEntries.length, rightEntries.length);

    for (let index = 0; index < commonLength; index++) {
      const [leftKey, leftValue] = leftEntries[index];
      const [rightKey, rightValue] = rightEntries[index];
      const valueRank = this.typeRank(leftValue) - this.typeRank(rightValue);
      if (valueRank !== 0) return valueRank;
      const keyComparison = this.comparePrimitive(leftKey, rightKey);
      if (keyComparison !== 0) return keyComparison;
      const valueComparison = this.compare(leftValue, rightValue);
      if (valueComparison !== 0) return valueComparison;
    }
    return leftEntries.length - rightEntries.length;
  }

  private compareSequences(left: readonly unknown[], right: readonly unknown[]): number {
    const commonLength = Math.min(left.length, right.length);
    for (let index = 0; index < commonLength; index++) {
      const comparison = this.compare(left[index], right[index]);
      if (comparison !== 0) return comparison;
    }
    return left.length - right.length;
  }

  private compareNumeric(left: NumericValue, right: NumericValue): number {
    if (left.kind !== 'finite') {
      if (right.kind !== 'finite') {
        if (left.kind !== right.kind) return left.kind === 'nan' ? -1 : 1;
        if (left.negative !== right.negative) return left.negative ? -1 : 1;
        return 0;
      }
      return left.kind === 'nan' || left.negative ? -1 : 1;
    }
    if (right.kind !== 'finite') {
      return right.kind === 'nan' || right.negative ? 1 : -1;
    }

    const scale = Math.max(left.scale, right.scale);
    const leftCoefficient = left.coefficient * 10n ** BigInt(scale - left.scale);
    const rightCoefficient = right.coefficient * 10n ** BigInt(scale - right.scale);
    return leftCoefficient === rightCoefficient
      ? 0
      : leftCoefficient < rightCoefficient ? -1 : 1;
  }

  private comparePrimitive<T extends string | number | boolean>(
    left: T,
    right: T,
  ): number {
    return left === right ? 0 : left < right ? -1 : 1;
  }

  private numericValue(value: unknown): NumericValue | undefined {
    if (typeof value === 'number') return this.parseNumeric(String(value));
    if (typeof value === 'bigint') return this.parseNumeric(value.toString());
    if (isNumericBsonValue(value)) {
      return this.parseNumeric(value.toString?.() ?? String(value));
    }
    return undefined;
  }

  private parseNumeric(text: string): NumericValue {
    if (text === 'NaN') return { kind: 'nan', negative: false };
    if (text === 'Infinity') return { kind: 'infinity', negative: false };
    if (text === '-Infinity') return { kind: 'infinity', negative: true };

    const match = /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text);
    if (!match) return { kind: 'nan', negative: false };

    const fraction = match[3] ?? '';
    let digits = `${match[2]}${fraction}`.replace(/^0+(?=\d)/, '');
    let scale = fraction.length - Number(match[4] ?? 0);
    while (scale > 0 && digits.endsWith('0')) {
      digits = digits.slice(0, -1);
      scale--;
    }
    if (/^0+$/.test(digits)) {
      return { kind: 'finite', coefficient: 0n, scale: 0 };
    }
    const coefficient = BigInt(digits) * (match[1] === '-' ? -1n : 1n);
    return { kind: 'finite', coefficient, scale };
  }

  private numericText(value: NumericValue): string {
    if (value.kind === 'nan') return 'NaN';
    if (value.kind === 'infinity') return value.negative ? '-Infinity' : 'Infinity';
    if (value.coefficient === 0n) return '0';
    const negative = value.coefficient < 0n;
    let digits = (negative ? -value.coefficient : value.coefficient).toString();
    let scale = value.scale;
    if (scale <= 0) {
      digits += '0'.repeat(-scale);
      scale = 0;
    }
    const text = scale >= digits.length
      ? `0.${'0'.repeat(scale - digits.length)}${digits}`
      : scale > 0
        ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}`
        : digits;
    return negative ? `-${text}` : text;
  }

  private typeRank(value: unknown): number {
    const bsonType = this.bsonType(value);
    if (bsonType === 'MinKey') return 0;
    if (value === undefined || value === null) return 1;
    if (this.numericValue(value) !== undefined) return 3;
    if (bsonType === 'BSONSymbol' || typeof value === 'string') return 4;
    if (this.isPlainDocument(value)) return 5;
    if (Array.isArray(value)) return 6;
    if (bsonType === 'Binary' || bsonType === 'Binary (UUID)') return 7;
    if (bsonType === 'ObjectId') return 8;
    if (typeof value === 'boolean') return 9;
    if (value instanceof Date) return 10;
    if (bsonType === 'Timestamp') return 11;
    if (value instanceof RegExp || bsonType === 'BSONRegExp') return 12;
    if (bsonType === 'Code') return 13;
    if (bsonType === 'MaxKey') return 127;
    return 100;
  }

  private comparisonText(value: unknown): string {
    if (typeof value === 'string') return value;
    if (this.isBsonObject(value)) return this.bsonText(value);
    if (this.isPlainDocument(value) || Array.isArray(value)) {
      return JSON.stringify(value);
    }
    return String(value);
  }

  private bsonText(value: BsonObject): string {
    return value.toHexString?.() ?? value.toString?.() ?? '';
  }

  private isBsonObject(value: unknown): value is BsonObject {
    return value !== null &&
      typeof value === 'object' &&
      typeof (value as BsonObject)._bsontype === 'string';
  }

  private bsonType(value: unknown): string | undefined {
    return this.isBsonObject(value) ? value._bsontype : undefined;
  }

  private isPlainDocument(value: unknown): value is Record<string, unknown> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return false;
    }
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  }
}

export const bsonValueSemantics = new BsonValueSemantics();

export const bsonValueEquals =
  (left: unknown, right: unknown): boolean => bsonValueSemantics.equals(left, right);

export const bsonValueCompare =
  (left: unknown, right: unknown): number => bsonValueSemantics.compare(left, right);

export const bsonValueKey =
  (value: unknown): string => bsonValueSemantics.key(value);

export function bsonValueIdentityKey(value: unknown): string {
  const objectId = sengoObjectIdHex(value);
  if (objectId !== undefined) return `sengoObjectId:${objectId}`;
  if (Array.isArray(value)) {
    return `array:[${value.map(item =>
      JSON.stringify(bsonValueIdentityKey(item))
    ).join(',')}]`;
  }
  if (
    value !== null &&
    typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null)
  ) {
    const fields = Object.entries(value).map(([key, child]) =>
      `${JSON.stringify(key)}:${JSON.stringify(bsonValueIdentityKey(child))}`,
    );
    return `object:{${fields.join(',')}}`;
  }
  return bsonValueKey(value);
}

/**
 * Sengo stores documents at a key derived from the string form of `_id`.
 * `_id` object keys intentionally retain broader primitive coercion.
 * BSON equality handles the narrower ObjectId/string reference identity.
 */
export function normalizeSengoId(value: unknown): unknown {
  if (value === null || value === undefined || value instanceof RegExp) {
    return value;
  }
  const objectId = sengoObjectIdHex(value);
  if (objectId !== undefined) return objectId;
  return typeof value === 'object' && 'toString' in value
    ? value.toString()
    : String(value);
}

export function sengoObjectIdHex(value: unknown): string | undefined {
  if (
    value !== null &&
    typeof value === 'object' &&
    (value as BsonObject)._bsontype === 'ObjectId' &&
    typeof (value as BsonObject).toHexString === 'function'
  ) {
    return (value as BsonObject).toHexString!();
  }
  if (typeof value === 'string' && /^[0-9a-f]{24}$/i.test(value)) {
    return value.toLowerCase();
  }
  return undefined;
}

export function uniqueBsonValues(values: readonly unknown[]): unknown[] {
  return values.filter((value, index) =>
    !values.slice(0, index).some(existing => bsonValueEquals(existing, value)),
  );
}
