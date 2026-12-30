import {
  containsValue,
  SetExpressionOperator,
  uniqueValues,
} from './operator';

export const setIntersectionExpressionOperator = new SetExpressionOperator({
  name: '$setIntersection',
  operandCode: 17047,
  evaluate: values => {
    if (values.length === 0) return [];
    return uniqueValues(values[0]).filter(value =>
      values.slice(1).every(valueset => containsValue(valueset, value)),
    );
  },
});
