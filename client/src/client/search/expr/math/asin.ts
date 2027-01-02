import { UnaryNumericExpressionOperator } from '../arithmetic/unary';
import { expressionError } from '../expressionOperator';

export const asinExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$asin',
  invalidCode: 28765,
  evaluate: value => {
    if (Number.isNaN(value)) return NaN;
    if (!Number.isFinite(value) || value < -1 || value > 1) {
      throw expressionError(50989, '$asin argument must be between -1 and 1');
    }
    return Math.asin(value);
  },
});
