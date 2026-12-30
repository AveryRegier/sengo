import type {
  ExpressionContext,
  ExpressionOperator,
} from '../expressionOperator';

class LiteralExpressionOperator implements ExpressionOperator {
  readonly name = '$literal';

  children(): unknown[] {
    return [];
  }

  evaluate(operand: unknown, _context: ExpressionContext): unknown {
    return operand;
  }

  validate(): void {}
}

export const literalExpressionOperator = new LiteralExpressionOperator();
