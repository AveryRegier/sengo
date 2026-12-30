import { SetExpressionOperator, uniqueValues } from './operator';

export const setUnionExpressionOperator = new SetExpressionOperator({
  name: '$setUnion',
  operandCode: 17043,
  evaluate: values => uniqueValues(values.flat()),
});
