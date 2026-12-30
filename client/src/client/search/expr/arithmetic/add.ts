import { ArithmeticExpressionOperator, evaluateDateOrNumbers } from './operator';

export const addExpressionOperator = new ArithmeticExpressionOperator({
  name: '$add',
  acceptScalar: true,
  acceptDateFirst: true,
  nonNumericCode: 14,
  evaluate: values => {
    if (values.length === 2 && values[0] instanceof Date) {
      return evaluateDateOrNumbers(values, (left, right) => left + right);
    }
    return values.reduce<number>((sum, value) => sum + (value as number), 0);
  },
});
