import { ArithmeticExpressionOperator } from './operator';

export const multiplyExpressionOperator = new ArithmeticExpressionOperator({
  name: '$multiply',
  nullBehavior: 'coerce',
  invalidBehavior: 'coerce',
  nonNumericCode: 14,
  evaluate: values => values.reduce(
    (product, value) => (product as number) * (value as number),
    1,
  ),
});
