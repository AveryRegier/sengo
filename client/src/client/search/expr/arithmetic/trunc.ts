import { RoundingExpressionOperator } from './rounding';

export const truncExpressionOperator = new RoundingExpressionOperator({
  name: '$trunc',
  round: Math.trunc,
});
