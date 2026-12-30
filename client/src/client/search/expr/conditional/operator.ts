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
  TOperand = unknown,
> implements ExpressionOperator {
  abstract readonly name: string;

  children(operand: unknown): unknown[] {
    this.validate(operand);
    return this.childrenOf(this.normalize(operand));
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    this.validate(operand);
    return this.evaluateNormalized(this.normalize(operand), context);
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

export function hasConditionalBranches(
  operand: object,
): operand is ConditionalOperand {
  return Object.prototype.hasOwnProperty.call(operand, 'if') &&
    Object.prototype.hasOwnProperty.call(operand, 'then') &&
    Object.prototype.hasOwnProperty.call(operand, 'else');
}
