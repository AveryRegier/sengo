import type {
  ExpressionContext,
  ExpressionOperator,
} from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { rejectBsonNumericOperands } from './operator';

class SigmoidExpressionOperator implements ExpressionOperator {
  readonly name = '$sigmoid';

  children(operand: unknown): unknown[] {
    return [operand];
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    const value = context.evaluate(operand);
    if (value === null || value === undefined) return null;
    rejectBsonNumericOperands(this.name, [value]);
    if (typeof value !== 'number') {
      throw expressionError(14, '$sigmoid requires a numeric operand');
    }
    return 1 / (1 + Math.exp(-value));
  }

  validate(): void {}
}

export const sigmoidExpressionOperator = new SigmoidExpressionOperator();
