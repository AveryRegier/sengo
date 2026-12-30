import type { ExpressionContext } from '../expressionOperator';
import { LogicalExpressionOperator } from './expressionOperator';

class NotExpressionOperator extends LogicalExpressionOperator {
  constructor() {
    super({ name: '$not', arity: 1 });
  }

  evaluate(operand: unknown, context: ExpressionContext): boolean {
    return !Boolean(context.evaluate(this.children(operand)[0]));
  }
}

export const notExpressionOperator = new NotExpressionOperator();
