import { UnaryNumericExpressionOperator } from '../arithmetic/unary';
import { expressionError } from '../expressionOperator';

export const acosExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$acos',
  invalidCode: 28765,
  evaluate: value => {
    if (Number.isNaN(value)) return NaN;
    if (!Number.isFinite(value) || value < -1 || value > 1) {
      throw expressionError(50989, '$acos argument must be between -1 and 1');
    }
    return Math.acos(value);
  },
});
