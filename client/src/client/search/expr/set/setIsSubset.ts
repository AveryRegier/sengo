import { containsValue, SetExpressionOperator } from './operator';

export const setIsSubsetExpressionOperator = new SetExpressionOperator({
  name: '$setIsSubset',
  arity: 2,
  operandCode: 17046,
  evaluate: values =>
    values[0].every(value => containsValue(values[1], value)),
});
