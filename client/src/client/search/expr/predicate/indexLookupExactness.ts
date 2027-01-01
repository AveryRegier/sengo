import { sengoObjectIdHex } from '../../../../util/bsonValue';

export function isCollisionFreeNonUniqueLookupValue(value: unknown): boolean {
  if (sengoObjectIdHex(value) !== undefined) return true;
  return typeof value === 'string' &&
    value !== '' &&
    value !== 'true' &&
    value !== 'false' &&
    value !== 'null' &&
    value !== 'undefined' &&
    !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) &&
    !/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) /.test(value) &&
    value !== '[object Object]';
}

export function areCollisionFreeNonUniqueLookupValues(
  values: readonly unknown[],
): boolean {
  return values.every(isCollisionFreeNonUniqueLookupValue);
}
