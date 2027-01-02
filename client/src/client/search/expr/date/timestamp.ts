import { Timestamp } from 'bson';
import { expressionError } from '../expressionOperator';

export function timestampPart(value: unknown, part: 'seconds' | 'increment'): number | null {
  if (value == null) return null;
  if (!(value instanceof Timestamp)) {
    const code = part === 'seconds' ? 5687301 : 5687302;
    const operator = part === 'seconds' ? '$tsSecond' : '$tsIncrement';
    throw expressionError(code, `${operator} input must be a timestamp`);
  }
  return part === 'seconds'
    ? value.getHighBitsUnsigned()
    : value.getLowBitsUnsigned();
}
