import { expressionError } from '../expressionOperator';
import { UnaryCompatibilityOperator } from '../compatibilityOperator';
import { bsonTypeName } from '../string/operator';

export const toDoubleExpressionOperator = new UnaryCompatibilityOperator(
  '$toDouble',
  value => {
    if (value == null) return null;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (typeof value === 'number') return value;
    if (typeof value === 'string') {
      if (value.length === 0) {
        throw expressionError(241, 'Empty string cannot be converted to double');
      }
      if (/^\s/.test(value) || /\s$/.test(value)) {
        throw expressionError(241, 'Leading whitespace cannot be converted to double');
      }
      if (/^[+-]?0[xX][\da-fA-F]+$/.test(value.trim())) {
        throw expressionError(241, 'Illegal hexadecimal input to $toDouble');
      }
      if (/^[-+]?(?:0[bB][01]+|0[oO][0-7]+)$/.test(value)) {
        throw expressionError(241, 'Did not consume whole string');
      }
      if (
        /^[-+]?(?:\d+\.?\d*|\.\d*)(?:[eE][-+]?\d+)?$/.test(value)
      ) {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) return parsed;
      }
      throw expressionError(241, 'Failed to parse number');
    }
    if (typeof value === 'object') {
      throw expressionError(241, `Unsupported conversion from ${bsonTypeName(value)} to double`);
    }
    throw expressionError(241, `Failed to parse number as double: ${bsonTypeName(value)}`);
  },
);
