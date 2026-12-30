import {
  containsValue,
  SetExpressionOperator,
  uniqueValues,
} from './operator';

export const setDifferenceExpressionOperator = new SetExpressionOperator({
  name: '$setDifference',
  arity: 2,
  operandCode: 17048,
  nullBehavior: 'propagate',
  evaluate: values => uniqueValues(values[0])
    .filter(value => !containsValue(values[1], value)),
});
