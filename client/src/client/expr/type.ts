import { MongoServerError } from '../../errors';
import { BaseOperator } from './operator';

type SupportedType = 'array' | 'bool' | 'null' | 'number' | 'object' | 'string';

const typeAliases: Readonly<Record<string, SupportedType>> = {
  array: 'array',
  bool: 'bool',
  null: 'null',
  number: 'number',
  object: 'object',
  string: 'string',
};

const numericTypes: Readonly<Record<number, SupportedType>> = {
  2: 'string',
  3: 'object',
  4: 'array',
  8: 'bool',
  10: 'null',
};

export class TypeOperator extends BaseOperator {
  readonly name = '$type';
  readonly canApplyAt = 'postLoad' as const;

  validate(queryValue: unknown): asserts queryValue is string | number | Array<string | number> {
    const operands = Array.isArray(queryValue) ? queryValue : [queryValue];
    if (operands.length === 0) {
      this.throwInvalidOperand('$type must match at least one type', 9);
    }

    for (const operand of operands) {
      if (typeof operand === 'string') {
        if (!Object.prototype.hasOwnProperty.call(typeAliases, operand)) {
          this.throwInvalidOperand(`$type unknown type name alias: ${operand}`, 2);
        }
        continue;
      }
      if (typeof operand === 'number') {
        if (!Number.isInteger(operand) || !Object.prototype.hasOwnProperty.call(numericTypes, operand)) {
          this.throwInvalidOperand(`$type invalid numerical type code: ${operand}`, 2);
        }
        continue;
      }
      this.throwInvalidOperand(
        '$type operand entries must be represented as a number or a string',
        14,
      );
    }
  }

  match(fieldValue: unknown, queryValue: unknown): boolean {
    const types = this.normalize(queryValue);
    const candidates = Array.isArray(fieldValue) ? [fieldValue, ...fieldValue] : [fieldValue];
    return candidates.some(candidate =>
      types.some(type => this.matchesType(candidate, type)),
    );
  }

  compare(): boolean {
    return this.notImplemented('index comparison');
  }

  expression(fieldValue: unknown, queryValue: unknown): boolean {
    return this.match(fieldValue, queryValue);
  }

  private normalize(queryValue: unknown): SupportedType[] {
    this.validate(queryValue);
    const operands = Array.isArray(queryValue) ? queryValue : [queryValue];
    return operands.map(operand =>
      typeof operand === 'string' ? typeAliases[operand] : numericTypes[operand],
    );
  }

  private matchesType(value: unknown, type: SupportedType): boolean {
    if (type === 'array') return Array.isArray(value);
    if (type === 'bool') return typeof value === 'boolean';
    if (type === 'null') return value === null;
    if (type === 'number') return typeof value === 'number';
    if (type === 'object') {
      return value !== null && typeof value === 'object' && !Array.isArray(value);
    }
    return typeof value === 'string';
  }

  private throwInvalidOperand(message: string, code: number): never {
    const error = new MongoServerError(message);
    error.code = code;
    throw error;
  }
}
