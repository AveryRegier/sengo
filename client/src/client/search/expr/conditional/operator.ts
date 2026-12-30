import type {
  ExpressionContext,
  ExpressionOperator,
} from '../expressionOperator';
import { expressionError } from '../expressionOperator';

export type ConditionalOperand<
  TCondition = unknown,
  TThen = unknown,
  TElse = unknown,
> = {
  if: TCondition;
  then: TThen;
  else: TElse;
};

export abstract class ConditionalExpressionOperator<
  TCondition = unknown,
  TThen = unknown,
  TElse = unknown,
  TResult = unknown,
> implements ExpressionOperator {
  abstract readonly name: string;

  children(
    operand: unknown,
  ): [TCondition, TThen, TElse] {
    this.validate(operand);
    return [operand.if, operand.then, operand.else];
  }

  evaluate(operand: unknown, context: ExpressionContext): TResult {
    this.validate(operand);
    const condition = context.evaluator.evaluate(
      context.document,
      operand.if,
    ) as TCondition;
    return this.selectResult(condition, operand, context);
  }

  validate(operand: unknown): asserts operand is ConditionalOperand<
    TCondition,
    TThen,
    TElse
  > {
    if (
      operand === null ||
      typeof operand !== 'object' ||
      Array.isArray(operand) ||
      !hasConditionalBranches(operand)
    ) {
      throw expressionError(
        17080,
        `Expression ${this.name} requires if, then, and else`,
      );
    }
  }

  protected abstract selectResult(
    condition: TCondition,
    operand: ConditionalOperand<TCondition, TThen, TElse>,
    context: ExpressionContext,
  ): TResult;
}

function hasConditionalBranches(
  operand: object,
): operand is ConditionalOperand {
  return Object.prototype.hasOwnProperty.call(operand, 'if') &&
    Object.prototype.hasOwnProperty.call(operand, 'then') &&
    Object.prototype.hasOwnProperty.call(operand, 'else');
}
