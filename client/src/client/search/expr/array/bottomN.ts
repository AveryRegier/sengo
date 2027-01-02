import { createRankedExpressionOperator } from './ranked';

export const bottomNExpressionOperator =
  createRankedExpressionOperator('$bottomN', 'bottom', true);
