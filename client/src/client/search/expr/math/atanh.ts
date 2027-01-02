import { UnaryNumericExpressionOperator } from '../arithmetic/unary';
import { expressionError } from '../expressionOperator';

export const atanhExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$atanh',
  invalidCode: 28765,
  evaluate: value => {
    if (Number.isNaN(value)) return NaN;
    if (value === 1) return Infinity;
    if (value === -1) return -Infinity;
    if (!Number.isFinite(value) || value <= -1 || value >= 1) {
      throw expressionError(50989, '$atanh argument must be strictly between -1 and 1');
    }
    return Math.atanh(value);
  },
});
