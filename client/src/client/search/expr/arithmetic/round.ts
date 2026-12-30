import { RoundingExpressionOperator } from './rounding';

export const roundExpressionOperator = new RoundingExpressionOperator({
  name: '$round',
  round: Math.round,
});
