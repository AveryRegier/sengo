import { UnaryNumericExpressionOperator } from './unary';
import { expressionError } from '../expressionOperator';

export const lnExpressionOperator = new UnaryNumericExpressionOperator({
  name: '$ln',
  invalidCode: 28765,
  evaluate: value => {
    if (Number.isNaN(value)) return NaN;
    if (value === Infinity) return Infinity;
    if (value <= 0) {
      throw expressionError(
        28766,
        '$ln cannot accept values less than or equal to 0',
      );
    }
    return Math.log(value);
  },
});
