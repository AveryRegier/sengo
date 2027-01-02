import { ArithmeticExpressionOperator, evaluateDateOrNumbers } from './operator';

export const addExpressionOperator = new ArithmeticExpressionOperator({
  name: '$add',
  acceptScalar: true,
  acceptDateFirst: true,
  nonNumericCode: 14,
  evaluate: values => {
    if (values.length === 1 && values[0] instanceof Date) {
      return values[0];
    }
    if (values.length >= 2 && values[0] instanceof Date) {
      const milliseconds = values
        .slice(1)
        .reduce<number>(
          (sum, value) => sum + (value as number),
          0,
        );
      return evaluateDateOrNumbers(
        [values[0], milliseconds],
        (left, right) => left + right,
      );
    }
    return values.reduce<number>((sum, value) => sum + (value as number), 0);
  },
});
