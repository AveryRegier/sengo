import { Long } from 'bson';
import type {
  ExpressionContext,
  ExpressionOperator,
} from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { isNumericBsonValue } from '../../../../util/bsonValue';

export function rejectBsonNumericOperands(name: string, values: readonly unknown[]): void {
  for (const value of values) {
    if (isNumericBsonValue(value)) {
      throw expressionError(
        14,
        `Expression ${name} does not support BSON ${value._bsontype} numeric operands`,
      );
    }
  }
}

type ArithmeticExpressionOptions = {
  name: string;
  arity?: number;
  acceptScalar?: boolean;
  acceptDateFirst?: boolean;
  acceptDatePair?: boolean;
  flattenSingleArray?: boolean;
  nullBehavior?: 'propagate' | 'ignore' | 'coerce';
  invalidBehavior?: 'throw' | 'ignore' | 'coerce';
  nonNumericCode: number;
  evaluate: (values: unknown[]) => unknown;
};

export class ArithmeticExpressionOperator implements ExpressionOperator {
  readonly name: string;

  constructor(private readonly options: ArithmeticExpressionOptions) {
    this.name = options.name;
  }

  children(operand: unknown): unknown[] {
    this.validate(operand);
    if (Array.isArray(operand)) return operand;
    return [operand];
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    const values = this.children(operand).map(value => context.evaluate(value));
    return this.evaluateValues(values);
  }

  evaluateValues(values: unknown[]): unknown {
    const operands = this.options.flattenSingleArray &&
      values.length === 1 &&
      Array.isArray(values[0])
      ? values[0]
      : values;
    const nonNullValues = this.options.nullBehavior === 'ignore'
      ? operands.filter(value => value !== null && value !== undefined)
      : operands;
    if (
      (this.options.nullBehavior === undefined ||
        this.options.nullBehavior === 'propagate') &&
      nonNullValues.some(value => value === null || value === undefined)
    ) {
      return null;
    }
    rejectBsonNumericOperands(this.name, nonNullValues);
    const numericValues = nonNullValues.filter((value, index) =>
      typeof value === 'number' ||
      (value instanceof Date && (
        (this.options.acceptDateFirst && index === 0) ||
        (
          this.options.acceptDatePair &&
          index === 1 &&
          nonNullValues[0] instanceof Date
        )
      )),
    );
    if (
      this.options.invalidBehavior !== 'ignore' &&
      this.options.invalidBehavior !== 'coerce' &&
      numericValues.length !== nonNullValues.length
    ) {
      throw expressionError(
        this.options.nonNumericCode,
        `Expression ${this.name} requires numeric operands`,
      );
    }
    return this.options.evaluate(
      this.options.invalidBehavior === 'ignore'
        ? numericValues
        : this.options.invalidBehavior === 'coerce'
          ? operands
          : nonNullValues,
    );
  }

  validate(operand: unknown): void {
    const operands = Array.isArray(operand) ? operand : [operand];
    if (!Array.isArray(operand) && !this.options.acceptScalar) {
      throw expressionError(
        16020,
        `Expression ${this.name} requires an array of operands`,
      );
    }
    if (
      this.options.arity !== undefined &&
      operands.length !== this.options.arity
    ) {
      throw expressionError(
        16020,
        `Expression ${this.name} takes exactly ${this.options.arity} arguments`,
      );
    }
  }
}

export function evaluateDateOrNumbers(
  values: unknown[],
  operation: (left: number, right: number) => number,
): unknown {
  const [left, right] = values;
  if (left instanceof Date && typeof right === 'number') {
    return new Date(operation(left.getTime(), right));
  }
  if (left instanceof Date && right instanceof Date) {
    return Long.fromString(
      (BigInt(left.getTime()) - BigInt(right.getTime())).toString(),
    );
  }
  return operation(left as number, right as number);
}
