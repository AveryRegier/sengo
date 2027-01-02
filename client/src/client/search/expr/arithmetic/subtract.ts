import { ArithmeticExpressionOperator, evaluateDateOrNumbers } from './operator';

export const subtractExpressionOperator = new ArithmeticExpressionOperator({
  name: '$subtract',
  arity: 2,
  acceptDateFirst: true,
  acceptDatePair: true,
  nonNumericCode: 14,
  evaluate: values =>
    evaluateDateOrNumbers(values, (left, right) => left - right),
});
