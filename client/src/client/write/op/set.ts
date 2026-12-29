import type { UpdateOperator } from './operator';

export const setOperator: UpdateOperator = {
  apply: (_current, operand) => ({ value: operand }),
};
