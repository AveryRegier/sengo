import { UnaryStringExpressionOperator } from './unary';
import { convertToString, isNullish } from './operator';

class ToLowerExpressionOperator extends UnaryStringExpressionOperator {
  readonly name = '$toLower';

  protected evaluateValue(value: unknown): unknown {
    if (isNullish(value)) return '';
    return convertToString(value, {
      name: this.name,
      errorCode: 16007,
    }).toLowerCase();
  }
}

export const toLowerExpressionOperator = new ToLowerExpressionOperator();
