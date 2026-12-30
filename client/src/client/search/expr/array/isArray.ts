import type { ExpressionContext } from '../expressionOperator';
import { ArrayExpressionOperator, evaluated, requireUnaryOperand } from './operator';

class IsArrayExpressionOperator extends ArrayExpressionOperator<[unknown]> {
  readonly name = '$isArray';

  protected childrenOf(operand: [unknown]): unknown[] {
    return operand;
  }

  protected evaluateNormalized(
    operand: [unknown],
    context: ExpressionContext,
  ): unknown {
    return Array.isArray(evaluated(context, operand)[0]);
  }

  protected normalize(operand: unknown): [unknown] {
    return requireUnaryOperand(operand, this.name);
  }
}

export const isArrayExpressionOperator = new IsArrayExpressionOperator();
