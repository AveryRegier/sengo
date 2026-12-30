import { SetExpressionOperator } from './operator';

export const allElementsTrueExpressionOperator = new SetExpressionOperator({
  name: '$allElementsTrue',
  arity: 1,
  operandCode: 17040,
  evaluate: values => values[0].every(Boolean),
});
