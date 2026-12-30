import type { ExpressionContext } from '../expressionOperator';
import {
  ArrayExpressionOperator,
  evaluated,
  isRecord,
  requireUnaryOperand,
} from './operator';

class ObjectToArrayExpressionOperator
  extends ArrayExpressionOperator<[unknown]> {
  readonly name = '$objectToArray';

  protected childrenOf(operand: [unknown]): unknown[] {
    return operand;
  }

  protected evaluateNormalized(
    operand: [unknown],
    context: ExpressionContext,
  ): unknown {
    const input = evaluated(context, operand)[0];
    if (input === null || input === undefined) return null;
    if (!isRecord(input)) {
      return this.invalid(40390, '$objectToArray requires a document input');
    }
    return Object.entries(input).map(([k, v]) => ({ k, v }));
  }

  protected normalize(operand: unknown): [unknown] {
    return requireUnaryOperand(operand, this.name);
  }
}

export const objectToArrayExpressionOperator =
  new ObjectToArrayExpressionOperator();
