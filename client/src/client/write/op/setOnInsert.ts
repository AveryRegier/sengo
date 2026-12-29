import type { UpdateOperator } from './operator';

export const setOnInsertOperator: UpdateOperator = {
  insertOnly: true,
  apply: (_current, operand) => ({ value: operand }),
};
