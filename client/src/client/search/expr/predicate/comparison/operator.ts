import { BaseOperator } from '../operator';
import { isDeepStrictEqual } from 'node:util';
import type {
  ExpressionContext,
  ExpressionOperator,
} from '../../expressionOperator';
import { expressionError } from '../../expressionOperator';

export abstract class ComparisonOperator<
  TValue = unknown,
  TQueryValue = TValue,
> extends BaseOperator<TValue, TQueryValue> {
  protected abstract compareValues(
    left: TValue,
    right: TQueryValue,
  ): boolean;

  match(foundValue: TValue, queryValue: TQueryValue): boolean {
    return this.compareValues(foundValue, queryValue);
  }

  compare(actualValue: TValue, queryValue: TQueryValue): boolean {
    return this.compareValues(actualValue, queryValue);
  }

  expression(left: TValue, right: TQueryValue): boolean {
    return this.compareValues(left, right);
  }
}

export class ComparisonExpressionOperator implements ExpressionOperator {
  constructor(
    readonly name: string,
    private readonly operator: BaseOperator<unknown, unknown>,
  ) {}

  children(operand: unknown): unknown[] {
    this.validate(operand);
    return operand;
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    const [left, right] = this.children(operand).map(argument =>
      context.evaluator.evaluate(context.document, argument),
    );
    return this.operator.expression(left, right);
  }

  validate(operand: unknown): asserts operand is [unknown, unknown] {
    if (!Array.isArray(operand) || operand.length !== 2) {
      throw expressionError(
        16020,
        `Expression ${this.name} takes exactly 2 arguments`,
      );
    }
  }
}

export function expressionValuesEqual(left: unknown, right: unknown): boolean {
  return isDeepStrictEqual(left, right);
}

export type ComparableValue =
  | number
  | bigint
  | string
  | boolean
  | Date;
