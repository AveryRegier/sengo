import { createHashOperator } from './hash/shared';

export const hexHashExpressionOperator = createHashOperator('$hexHash', true);
