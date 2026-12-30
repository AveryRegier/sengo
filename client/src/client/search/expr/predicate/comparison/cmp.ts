import type { ExpressionContext } from '../../expressionOperator';
import { expressionError } from '../../expressionOperator';
import { compareUnknown } from '../../array/operator';
import type { ExpressionOperator } from '../../expressionOperator';

class CmpExpressionOperator implements ExpressionOperator {
  readonly name = '$cmp';

  children(operand: unknown): unknown[] {
    this.validate(operand);
    return operand;
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    const [left, right] = this.children(operand).map(value =>
      context.evaluate(value),
    );
    return Math.sign(compareUnknown(left, right));
  }

  validate(operand: unknown): asserts operand is [unknown, unknown] {
    if (!Array.isArray(operand) || operand.length !== 2) {
      throw expressionError(
        16020,
        'Expression $cmp takes exactly 2 arguments',
      );
    }
  }
}

export const cmpExpressionOperator = new CmpExpressionOperator();
