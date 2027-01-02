import { Long } from 'bson';
import type {
  ExpressionContext,
  ExpressionOperator,
} from '../expressionOperator';
import { expressionError } from '../expressionOperator';

export abstract class StringExpressionOperator<TOperand>
  implements ExpressionOperator {
  abstract readonly name: string;

  children(operand: unknown): unknown[] {
    return this.childrenOf(this.normalize(operand));
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    const normalized = this.normalize(operand);
    return this.evaluateNormalized(normalized, context);
  }

  validate(operand: unknown): void {
    this.normalize(operand);
  }

  protected abstract childrenOf(operand: TOperand): unknown[];

  protected abstract evaluateNormalized(
    operand: TOperand,
    context: ExpressionContext,
  ): unknown;

  protected abstract normalize(operand: unknown): TOperand;

  protected invalid(code: number, message: string): never {
    throw expressionError(code, message);
  }
}

export function evaluated(
  context: ExpressionContext,
  operands: unknown[],
): unknown[] {
  return operands.map(operand => context.evaluate(operand));
}

export function isNullish(value: unknown): value is null | undefined {
  return value === null || value === undefined;
}

export function bsonTypeName(value: unknown): string {
  if (value === undefined) return 'missing';
  if (value === null) return 'null';
  if (value instanceof Date) return 'date';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'string') return 'string';
  if (typeof value === 'boolean') return 'bool';
  if (typeof value === 'bigint') return 'long';
  if (typeof value === 'number') return Number.isInteger(value) ? 'int' : 'double';
  if (typeof value === 'object') {
    const bsonType = (value as { _bsontype?: unknown })._bsontype;
    if (bsonType === 'Code') return 'javascript';
    if (bsonType === 'Int32') return 'int';
    if (bsonType === 'Long') return 'long';
    if (bsonType === 'Double') return 'double';
    if (bsonType === 'Decimal128') return 'decimal';
    if (bsonType === 'ObjectId') return 'objectId';
    if (bsonType === 'Binary') return 'binData';
    if (bsonType === 'Timestamp') return 'timestamp';
    if (isSerializedLong(value)) return 'long';
    if ('$numberDecimal' in value) return 'decimal';
  }
  return 'object';
}

export function convertToString(
  value: unknown,
  operator: {
    name: string;
    allowBoolean?: boolean;
    errorCode: number;
  },
): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'bigint') return value.toString();
  if (operator.allowBoolean && typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString();

  if (value !== null && typeof value === 'object') {
    const bson = value as {
      _bsontype?: unknown;
      toHexString?: () => string;
      toString?: () => string;
      value?: unknown;
      $numberDecimal?: unknown;
    };
    if (
      bson._bsontype === 'Int32' ||
      bson._bsontype === 'Long' ||
      bson._bsontype === 'Decimal128' ||
      bson._bsontype === 'Double'
    ) {
      return String(bson.toString?.());
    }
    if (bson._bsontype === 'ObjectId') {
      return String(bson.toHexString?.());
    }
    if (isSerializedLong(value)) {
      const long = value as { low: number; high: number; unsigned: boolean };
      return new Long(long.low, long.high, long.unsigned).toString();
    }
    if (typeof bson.$numberDecimal === 'string') {
      return bson.$numberDecimal;
    }
  }

  const type = bsonTypeName(value);
  if (operator.name === '$toString') {
    throw expressionError(
      operator.errorCode,
      `Unsupported conversion from ${type} to string in $convert`,
    );
  }
  throw expressionError(
    operator.errorCode,
    `can't convert from BSON type ${type} to String`,
  );
}

export function requireString(
  value: unknown,
  name: string,
  code: number,
): asserts value is string {
  if (typeof value !== 'string') {
    throw expressionError(
      code,
      `${name} requires a string argument, found: ${bsonTypeName(value)}`,
    );
  }
}

export function requireObjectArgument(
  operand: unknown,
  name: string,
  requiredFields: readonly string[],
  errorCodes: {
    nonObject: number;
    required: Record<string, number>;
    unknown: number;
  },
): Record<string, unknown> {
  if (operand === null || typeof operand !== 'object' || Array.isArray(operand)) {
    throw expressionError(
      errorCodes.nonObject,
      `${name} requires an object as an argument`,
    );
  }
  const record = operand as Record<string, unknown>;
  for (const field of requiredFields) {
    if (!Object.prototype.hasOwnProperty.call(record, field)) {
      throw expressionError(
        errorCodes.required[field],
        `${name} requires '${field}' to be specified`,
      );
    }
  }
  const unknown = Object.keys(record).find(field =>
    !requiredFields.includes(field),
  );
  if (unknown !== undefined) {
    throw expressionError(
      errorCodes.unknown,
      `${name} found an unknown argument: ${unknown}`,
    );
  }
  return record;
}

export function requireIntegralIndex(
  value: unknown,
  options: {
    codeForType: number;
    codeForIntegral: number;
    codeForNonnegative: number;
    kind: 'starting index' | 'ending index' | 'length';
  },
): number {
  const { codeForType, codeForIntegral, codeForNonnegative, kind } = options;
  if (typeof value !== 'number') {
    throw expressionError(
      codeForType,
      `${kind} must be a numeric type (is BSON type ${bsonTypeName(value)})`,
    );
  }
  if (!Number.isInteger(value) || value > 0x7fffffff) {
    throw expressionError(
      codeForIntegral,
      `${kind} cannot be represented as a 32-bit integral value`,
    );
  }
  if (value < 0) {
    throw expressionError(
      codeForNonnegative,
      kind === 'length'
        ? 'length must be a nonnegative integer'
        : 'starting index must be nonnegative integer',
    );
  }
  return value;
}

function isSerializedLong(value: object): boolean {
  const candidate = value as Record<string, unknown>;
  return typeof candidate.low === 'number' &&
    typeof candidate.high === 'number' &&
    typeof candidate.unsigned === 'boolean' &&
    Object.keys(candidate).every(key =>
      key === 'low' || key === 'high' || key === 'unsigned',
    );
}
