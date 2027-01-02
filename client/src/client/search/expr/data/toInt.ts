import { expressionError } from '../expressionOperator';
import { UnaryCompatibilityOperator } from '../compatibilityOperator';
import { bsonTypeName } from '../string/operator';

export const toIntExpressionOperator = new UnaryCompatibilityOperator(
  '$toInt',
  value => {
    if (value == null) return null;
    let converted: number;
    if (typeof value === 'boolean') converted = value ? 1 : 0;
    else if (typeof value === 'number') converted = Math.trunc(value);
    else if (typeof value === 'string' && /^[+-]?\d+$/.test(value.trim())) {
      converted = Number(value);
    } else {
      if (typeof value === 'object') {
        throw expressionError(241, `Unsupported conversion from ${bsonTypeName(value)} to int`);
      }
      throw expressionError(241, 'Failed to parse number as int');
    }
    if (converted < -2147483648 || converted > 2147483647) {
      throw expressionError(241, 'overflow converting value to int');
    }
    return converted;
  },
);
