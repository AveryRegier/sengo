import { UnaryStringExpressionOperator } from './unary';
import { requireString } from './operator';

class StrLenCpExpressionOperator extends UnaryStringExpressionOperator {
  readonly name = '$strLenCP';

  protected evaluateValue(value: unknown): unknown {
    requireString(value, this.name, 34471);
    return Array.from(value).length;
  }
}

export const strLenCpExpressionOperator = new StrLenCpExpressionOperator();
