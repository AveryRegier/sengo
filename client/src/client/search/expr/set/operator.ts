import type {
  ExpressionContext,
  ExpressionOperator,
} from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { bsonValueEquals } from '../../../../util/bsonValue';

type SetExpressionOptions = {
  name: string;
  operandCode: number;
  arity?: number;
  minimumArity?: number;
  arityCode?: number;
  nullBehavior?: 'propagate' | 'reject';
  evaluate: (values: unknown[][]) => unknown;
};

export class SetExpressionOperator implements ExpressionOperator {
  readonly name: string;

  constructor(private readonly options: SetExpressionOptions) {
    this.name = options.name;
  }

  children(operand: unknown): unknown[] {
    return this.normalize(operand);
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    const evaluated = this.normalize(operand)
      .map(expression => context.evaluate(expression));
    if (
      this.options.nullBehavior === 'propagate' &&
      evaluated.some(value => value === null || value === undefined)
    ) {
      return null;
    }
    const values = evaluated.map(value => {
      if (!Array.isArray(value)) {
        throw expressionError(
          this.options.operandCode,
          `Expression ${this.name} requires array operands`,
        );
      }
      return value;
    });
    return this.options.evaluate(values);
  }

  validate(operand: unknown): void {
    this.normalize(operand);
  }

  private normalize(operand: unknown): unknown[] {
    if (!Array.isArray(operand)) {
      throw expressionError(
        this.options.operandCode,
        `Expression ${this.name} requires an array of operands`,
      );
    }
    if (
      (this.options.arity !== undefined &&
        operand.length !== this.options.arity) ||
      (this.options.minimumArity !== undefined &&
        operand.length < this.options.minimumArity)
    ) {
      throw expressionError(
        this.options.arityCode ?? 16020,
        `Expression ${this.name} has invalid arity`,
      );
    }
    return operand;
  }
}

export function containsValue(values: unknown[], candidate: unknown): boolean {
  return values.some(value => bsonValueEquals(value, candidate));
}

export function uniqueValues(values: unknown[]): unknown[] {
  return values.filter((value, index) =>
    !values.slice(0, index).some(existing =>
      bsonValueEquals(existing, value),
    ),
  );
}
