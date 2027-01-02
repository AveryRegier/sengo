import { createHash } from 'node:crypto';
import { Binary, ObjectId, Timestamp } from 'bson';
import type { ExpressionContext, ExpressionOperator } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { isRecord } from '../array/operator';
import { bsonTypeName } from '../string/operator';

class UnaryCompatibilityOperator implements ExpressionOperator {
  constructor(
    readonly name: string,
    private readonly operation: (value: unknown) => unknown,
  ) {}

  children(operand: unknown): unknown[] {
    return [operand];
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    return this.operation(context.evaluate(operand));
  }

  validate(): void {}
}

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

export const toBoolExpressionOperator = new UnaryCompatibilityOperator(
  '$toBool',
  value => value == null ? null : value !== false && value !== 0,
);

export const toDoubleExpressionOperator = new UnaryCompatibilityOperator(
  '$toDouble',
  value => {
    if (value == null) return null;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (typeof value === 'number') return value;
    if (typeof value === 'string') {
      if (/^[+-]?0[xX][\da-fA-F]+$/.test(value.trim())) {
        throw expressionError(241, 'Illegal hexadecimal input to $toDouble');
      }
      const parsed = Number(value);
      if (!Number.isNaN(parsed)) return parsed;
    }
    if (typeof value === 'object') {
      throw expressionError(241, `Unsupported conversion from ${bsonTypeName(value)} to double`);
    }
    throw expressionError(241, `Failed to parse number as double: ${bsonTypeName(value)}`);
  },
);

export const toIntExpressionOperator = new UnaryCompatibilityOperator(
  '$toInt',
  value => {
    if (value == null) return null;
    let converted: number;
    if (typeof value === 'boolean') converted = value ? 1 : 0;
    else if (typeof value === 'number') converted = Math.trunc(value);
    else if (typeof value === 'string' && /^[+-]?\d+$/.test(value.trim())) {
      converted = Number(value);
    } else {
      if (typeof value === 'object') {
        throw expressionError(241, `Unsupported conversion from ${bsonTypeName(value)} to int`);
      }
      throw expressionError(241, 'Failed to parse number as int');
    }
    if (converted < -2147483648 || converted > 2147483647) {
      throw expressionError(241, 'overflow converting value to int');
    }
    return converted;
  },
);

export const toObjectExpressionOperator = new UnaryCompatibilityOperator(
  '$toObject',
  value => {
    if (value == null) return null;
    if (typeof value !== 'string') {
      throw expressionError(241, `Unsupported conversion from ${bsonTypeName(value)} to object`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch {
      throw expressionError(241, 'Failed to parse value as valid JSON object');
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw expressionError(241, "expected type 'object' for valid JSON conversion");
    }
    return parsed;
  },
);

export const toObjectIdExpressionOperator = new UnaryCompatibilityOperator(
  '$toObjectId',
  value => {
    if (value == null) return null;
    if (typeof value !== 'string') {
      throw expressionError(241, `Unsupported conversion from ${bsonTypeName(value)} to objectId`);
    }
    if (value.length !== 24) {
      throw expressionError(241, 'Invalid string length for ObjectId');
    }
    if (!/^[\da-fA-F]{24}$/.test(value)) {
      throw expressionError(241, 'Invalid character in ObjectId string');
    }
    return new ObjectId(value);
  },
);

export const toUUIDExpressionOperator = new UnaryCompatibilityOperator(
  '$toUUID',
  value => {
    if (value == null) return null;
    if (typeof value !== 'string' ||
      !/^[\da-fA-F]{8}-[\da-fA-F]{4}-[\da-fA-F]{4}-[\da-fA-F]{4}-[\da-fA-F]{12}$/.test(value)) {
      throw expressionError(241, 'Invalid UUID string');
    }
    return new Binary(Buffer.from(value.replace(/-/g, ''), 'hex'), 4);
  },
);

export const typeExpressionOperator = new UnaryCompatibilityOperator(
  '$type',
  bsonTypeName,
);

export const isNumberExpressionOperator = new UnaryCompatibilityOperator(
  '$isNumber',
  value => typeof value === 'number' ||
    typeof value === 'bigint' ||
    (
      value !== null &&
      typeof value === 'object' &&
      ['Int32', 'Long', 'Double', 'Decimal128'].includes(
        String((value as { _bsontype?: unknown })._bsontype),
      )
    ),
);

export const subtypeExpressionOperator = new UnaryCompatibilityOperator(
  '$subtype',
  value => {
    if (value == null) return null;
    if (value instanceof Binary) return value.sub_type;
    throw expressionError(10389300, '$subtype argument does not have a subtype');
  },
);

export const timestampSecondExpressionOperator = new UnaryCompatibilityOperator(
  '$tsSecond',
  value => timestampPart(value, 'seconds'),
);

export const timestampIncrementExpressionOperator = new UnaryCompatibilityOperator(
  '$tsIncrement',
  value => timestampPart(value, 'increment'),
);

function timestampPart(value: unknown, part: 'seconds' | 'increment'): number | null {
  if (value == null) return null;
  if (!(value instanceof Timestamp)) {
    const code = part === 'seconds' ? 5687301 : 5687302;
    const operator = part === 'seconds' ? '$tsSecond' : '$tsIncrement';
    throw expressionError(code, `${operator} input must be a timestamp`);
  }
  return part === 'seconds'
    ? value.getHighBitsUnsigned()
    : value.getLowBitsUnsigned();
}

export const getFieldExpressionOperator: ExpressionOperator = {
  name: '$getField',
  children(operand: unknown): unknown[] {
    if (typeof operand === 'string') return [];
    return isRecord(operand)
      ? [operand.field, ...(hasOwn(operand, 'input') ? [operand.input] : [])]
      : [];
  },
  validate(operand: unknown): void {
    if (typeof operand === 'string') return;
    if (!isRecord(operand)) {
      throw expressionError(3041701, '$getField requires a string or object argument');
    }
    if (!hasOwn(operand, 'field')) {
      throw expressionError(3041702, "$getField requires 'field'");
    }
  },
  evaluate(operand: unknown, context: ExpressionContext): unknown {
    this.validate(operand);
    const record = typeof operand === 'string' ? { field: operand } : operand as Record<string, unknown>;
    const field = context.evaluate(record.field);
    const input = hasOwn(record, 'input')
      ? context.evaluate(record.input)
      : context.variables.CURRENT;
    if (input == null) return null;
    if (typeof field !== 'string') {
      throw expressionError(3041704, '$getField field must evaluate to a string');
    }
    if (!isRecord(input)) {
      throw expressionError(3041703, '$getField input must evaluate to an object');
    }
    return hasOwn(input, field) ? input[field] : undefined;
  },
};

export const randExpressionOperator: ExpressionOperator = {
  name: '$rand',
  children(operand: unknown): unknown[] {
    this.validate(operand);
    return [];
  },
  validate(operand: unknown): void {
    if (!isRecord(operand)) {
      throw expressionError(10065, '$rand expected an object');
    }
    if (Object.keys(operand).length !== 0) {
      throw expressionError(3040501, '$rand does not currently accept arguments');
    }
  },
  evaluate(operand: unknown): unknown {
    this.validate(operand);
    return Math.random();
  },
};

export const hashExpressionOperators: Record<string, ExpressionOperator> = {
  $hash: createHashOperator('$hash', false),
  $hexHash: createHashOperator('$hexHash', true),
};

export const dataCompatibilityOperators: Record<string, ExpressionOperator> = {
  $toBool: toBoolExpressionOperator,
  $toDouble: toDoubleExpressionOperator,
  $toInt: toIntExpressionOperator,
  $toObject: toObjectExpressionOperator,
  $toObjectId: toObjectIdExpressionOperator,
  $toUUID: toUUIDExpressionOperator,
  $type: typeExpressionOperator,
  $isNumber: isNumberExpressionOperator,
  $subtype: subtypeExpressionOperator,
  $tsSecond: timestampSecondExpressionOperator,
  $tsIncrement: timestampIncrementExpressionOperator,
  $getField: getFieldExpressionOperator,
  $rand: randExpressionOperator,
  ...hashExpressionOperators,
};

function createHashOperator(name: string, hexadecimal: boolean): ExpressionOperator {
  return {
    name,
    children(operand: unknown): unknown[] {
      return isRecord(operand) ? [operand.input, operand.algorithm] : [];
    },
    validate(operand: unknown): void {
      if (!isRecord(operand)) throw expressionError(9, `${name} requires an object`);
      for (const field of ['input', 'algorithm']) {
        if (!hasOwn(operand, field)) {
          throw expressionError(9, `Missing '${field}' parameter to ${name}`);
        }
      }
    },
    evaluate(operand: unknown, context: ExpressionContext): unknown {
      this.validate(operand);
      const args = operand as Record<string, unknown>;
      const input = context.evaluate(args.input);
      if (input == null) return null;
      const algorithm = context.evaluate(args.algorithm);
      if (algorithm !== 'md5' && algorithm !== 'sha256' && algorithm !== 'xxh64') {
        throw expressionError(10754002, `${name} supports only supported algorithms: md5, sha256, xxh64`);
      }
      const bytes = hashInput(input, name);
      const digest = algorithm === 'xxh64'
        ? xxh64(bytes)
        : createHash(algorithm).update(bytes).digest();
      if (hexadecimal) return Buffer.from(digest).toString('hex').toUpperCase();
      return new Binary(Buffer.from(digest));
    },
  };
}

function hashInput(value: unknown, name: string): Buffer {
  if (typeof value === 'string') return Buffer.from(value, 'utf8');
  if (value instanceof Binary) {
    return Buffer.from(value.buffer.subarray(0, value.position));
  }
  throw expressionError(10754000, `${name} input must be a valid UTF-8 string or binData`);
}

function xxh64(input: Buffer): Buffer {
  const mask = (1n << 64n) - 1n;
  const p1 = 0x9e3779b185ebca87n;
  const p2 = 0xc2b2ae3d27d4eb4fn;
  const p3 = 0x165667b19e3779f9n;
  const p4 = 0x85ebca77c2b2ae63n;
  const p5 = 0x27d4eb2f165667c5n;
  const rotate = (value: bigint, bits: bigint): bigint =>
    ((value << bits) | (value >> (64n - bits))) & mask;
  const round = (acc: bigint, value: bigint): bigint =>
    (rotate((acc + value * p2) & mask, 31n) * p1) & mask;
  let offset = 0;
  let hash: bigint;

  if (input.length >= 32) {
    let v1 = (p1 + p2) & mask;
    let v2 = p2;
    let v3 = 0n;
    let v4 = (-p1) & mask;
    const read64 = (at: number): bigint => input.readBigUInt64LE(at);
    while (offset <= input.length - 32) {
      v1 = round(v1, read64(offset)); offset += 8;
      v2 = round(v2, read64(offset)); offset += 8;
      v3 = round(v3, read64(offset)); offset += 8;
      v4 = round(v4, read64(offset)); offset += 8;
    }
    hash = (rotate(v1, 1n) + rotate(v2, 7n) + rotate(v3, 12n) + rotate(v4, 18n)) & mask;
    for (const value of [v1, v2, v3, v4]) {
      hash ^= round(0n, value);
      hash = (hash * p1 + p4) & mask;
    }
  } else {
    hash = p5;
  }

  hash = (hash + BigInt(input.length)) & mask;
  while (offset <= input.length - 8) {
    hash ^= round(0n, input.readBigUInt64LE(offset));
    hash = (rotate(hash, 27n) * p1 + p4) & mask;
    offset += 8;
  }
  if (offset <= input.length - 4) {
    hash ^= (BigInt(input.readUInt32LE(offset)) * p1) & mask;
    hash = (rotate(hash, 23n) * p2 + p3) & mask;
    offset += 4;
  }
  while (offset < input.length) {
    hash ^= (BigInt(input[offset]) * p5) & mask;
    hash = (rotate(hash, 11n) * p1) & mask;
    offset++;
  }
  hash ^= hash >> 33n;
  hash = (hash * p2) & mask;
  hash ^= hash >> 29n;
  hash = (hash * p3) & mask;
  hash ^= hash >> 32n;
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64BE(hash & mask);
  return bytes;
}
