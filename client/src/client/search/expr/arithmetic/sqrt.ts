import { UnaryNumericExpressionOperator } from './unary';
import { expressionError } from '../expressionOperator';

export const sqrtExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$sqrt',
  invalidCode: 28765,
  evaluate: value => {
    if (!Number.isFinite(value) || value < 0) {
      throw expressionError(
        28714,
        '$sqrt cannot accept negative or infinite values',
      );
    }
    return Math.sqrt(value);
  },
});
