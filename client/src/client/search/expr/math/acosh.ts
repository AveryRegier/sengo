import { UnaryNumericExpressionOperator } from '../arithmetic/unary';
import { expressionError } from '../expressionOperator';

export const acoshExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$acosh',
  invalidCode: 28765,
  evaluate: value => {
    if (Number.isNaN(value)) return NaN;
    if (value === Infinity) return Infinity;
    if (value < 1) {
      throw expressionError(50989, '$acosh argument must be at least 1');
    }
    return Math.acosh(value);
  },
});
