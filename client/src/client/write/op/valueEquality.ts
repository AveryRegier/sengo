import { bsonValueEquals } from '../../../util/bsonValue';

export function orderedDeepEqual(left: unknown, right: unknown): boolean {
  return bsonValueEquals(left, right);
}
