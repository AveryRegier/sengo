import { UnaryStringExpressionOperator } from './unary';
import { convertToString, isNullish } from './operator';

class ToStringExpressionOperator extends UnaryStringExpressionOperator {
  readonly name = '$toString';

  protected evaluateValue(value: unknown): unknown {
    if (isNullish(value)) return null;
    return convertToString(value, {
      name: this.name,
      allowBoolean: true,
      errorCode: 241,
    });
  }
}

export const toStringExpressionOperator = new ToStringExpressionOperator();
