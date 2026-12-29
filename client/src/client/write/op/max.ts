import type { UpdateOperator } from './operator';

export const maxOperator: UpdateOperator = {
  apply: (current, operand, exists) => {
    if (!exists || (current as any) < (operand as any)) {
      return { value: operand };
    }
    return { value: current, unchanged: true };
  },
};
