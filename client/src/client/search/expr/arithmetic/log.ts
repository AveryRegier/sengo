import { ArithmeticExpressionOperator } from './operator';
import { expressionError } from '../expressionOperator';

export const logExpressionOperator = new ArithmeticExpressionOperator({
  name: '$log',
  arity: 2,
  nonNumericCode: 28756,
  evaluate: values => {
    const [value, base] = values as [number, number];
    if (Number.isNaN(value) || Number.isNaN(base)) return NaN;
    if (base === Infinity) return 0;
    if (value === Infinity) {
      if (base !== 0 && base !== 1) return Infinity;
    }
    if (value <= 0) {
      throw expressionError(
        28758,
        '$log cannot accept values less than or equal to 0',
      );
    }
    if (!Number.isFinite(base) || base <= 0 || base === 1) {
      throw expressionError(
        28759,
        '$log base cannot be 0 or 1',
      );
    }
    return Math.log(value) / Math.log(base);
  },
});
