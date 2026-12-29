import { MongoServerError } from '../../../errors';
import type { UpdateOperator } from './operator';

function numericError(): MongoServerError {
  const error = new MongoServerError('$mul requires numeric values');
  error.code = 14;
  return error;
}

function numericOperand(operand: unknown): number {
  if (typeof operand !== 'number') throw numericError();
  return operand;
}

export const mulOperator: UpdateOperator = {
  validate: numericOperand,
  apply: (current, operand, exists) => {
    const multiplier = numericOperand(operand);
    if (!exists) return { value: 0 };
    if (typeof current !== 'number') throw numericError();
    return { value: current * multiplier };
  },
};
