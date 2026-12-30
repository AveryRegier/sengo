import type {
  ExpressionContext,
  ExpressionOperator,
} from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { isRecordOperand } from './time';

export abstract class DateExpressionOperator<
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

  protected recordOperand(
    operand: unknown,
    code = 9,
  ): Record<string, unknown> {
    if (!isRecordOperand(operand)) {
      return this.invalid(code, `${this.name} requires an object argument`);
    }
    return operand;
  }
}
