import type { ExpressionContext } from '../expressionOperator';
import { StringExpressionOperator, evaluated } from './operator';
import { expressionError } from '../expressionOperator';

export type UnaryStringOperand = [unknown];

export abstract class UnaryStringExpressionOperator
  extends StringExpressionOperator<UnaryStringOperand> {
  protected childrenOf(operand: UnaryStringOperand): unknown[] {
    return operand;
  }

  protected evaluateNormalized(
    operand: UnaryStringOperand,
    context: ExpressionContext,
  ): unknown {
    return this.evaluateValue(evaluated(context, operand)[0]);
  }

  protected normalize(operand: unknown): UnaryStringOperand {
    const operands = Array.isArray(operand) ? operand : [operand];
    if (operands.length !== 1) {
      throw expressionError(
        this.name === '$toString' ? 50723 : 16020,
        this.name === '$toString'
          ? `$toString requires a single argument, got ${operands.length}`
          : `Expression ${this.name} takes exactly 1 arguments`,
      );
    }
    return operands as UnaryStringOperand;
  }

  protected abstract evaluateValue(value: unknown): unknown;
}
