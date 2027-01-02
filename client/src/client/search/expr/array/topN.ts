import { createRankedExpressionOperator } from './ranked';

export const topNExpressionOperator =
  createRankedExpressionOperator('$topN', 'top', true);
