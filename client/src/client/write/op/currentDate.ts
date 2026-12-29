import { Timestamp } from 'bson';
import { MongoServerError } from '../../../errors';
import type { UpdateOperator } from './operator';

type CurrentDateType = 'date' | 'timestamp';

function invalidSpecification(): MongoServerError {
  const error = new MongoServerError(
    '$currentDate requires true, false, { $type: "date" }, or { $type: "timestamp" }',
  );
  error.code = 2;
  return error;
}

function resultType(operand: unknown): CurrentDateType {
  if (typeof operand === 'boolean') return 'date';
  if (operand === null || typeof operand !== 'object' || Array.isArray(operand)) {
    throw invalidSpecification();
  }
  const keys = Object.keys(operand);
  if (keys.length !== 1 || keys[0] !== '$type') throw invalidSpecification();
  const type = (operand as Record<string, unknown>).$type;
  if (type !== 'date' && type !== 'timestamp') throw invalidSpecification();
  return type;
}

export const currentDateOperator: UpdateOperator = {
  validate: resultType,
  apply: (_current, operand, _exists, context) => {
    const operationTime = context?.operationTime ?? new Date();
    if (resultType(operand) === 'timestamp') {
      return {
        value: new Timestamp({
          t: Math.floor(operationTime.getTime() / 1000),
          i: 0,
        }),
      };
    }
    return { value: new Date(operationTime.getTime()) };
  },
};
