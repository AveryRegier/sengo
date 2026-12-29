import type { UpdateOperator } from './operator';

export const unsetOperator: UpdateOperator = {
  apply: () => ({ value: undefined, remove: true }),
};
