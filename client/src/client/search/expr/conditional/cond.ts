import type { ExpressionContext } from '../expressionOperator';
import {
  ConditionalExpressionOperator,
  type ConditionalOperand,
} from './operator';

export class CondExpressionOperator extends ConditionalExpressionOperator {
  readonly name = '$cond';

  protected selectResult(
    condition: unknown,
    operand: ConditionalOperand,
    context: ExpressionContext,
  ): unknown {
    const branch = condition ? operand.then : operand.else;
    return context.evaluator.evaluate(context.document, branch);
  }
}

export const condExpressionOperator = new CondExpressionOperator();
