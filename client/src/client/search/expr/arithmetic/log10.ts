import { UnaryNumericExpressionOperator } from './unary';
import { expressionError } from '../expressionOperator';

export const log10ExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$log10',
  invalidCode: 28765,
  evaluate: value => {
    if (Number.isNaN(value)) return NaN;
    if (value === Infinity) return Infinity;
    if (value <= 0) {
      throw expressionError(
        28761,
        '$log10 cannot accept values less than or equal to 0',
      );
    }
    return Math.log10(value);
  },
});
