import { UnaryStringExpressionOperator } from './unary';
import { convertToString, isNullish } from './operator';

class ToUpperExpressionOperator extends UnaryStringExpressionOperator {
  readonly name = '$toUpper';

  protected evaluateValue(value: unknown): unknown {
    if (isNullish(value)) return '';
    return convertToString(value, {
      name: this.name,
      errorCode: 16007,
    }).toUpperCase();
  }
}

export const toUpperExpressionOperator = new ToUpperExpressionOperator();
