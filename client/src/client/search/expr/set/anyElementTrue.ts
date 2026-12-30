import { SetExpressionOperator } from './operator';

export const anyElementTrueExpressionOperator = new SetExpressionOperator({
  name: '$anyElementTrue',
  arity: 1,
  operandCode: 17041,
  evaluate: values => values[0].some(Boolean),
});
