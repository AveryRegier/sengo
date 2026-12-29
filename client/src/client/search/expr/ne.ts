import { BaseOperator } from './operator';
import type { FieldPathMatchContext } from './operator';
import { isDeepStrictEqual } from 'node:util';

export function equalValues(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (typeof left === 'number' && typeof right === 'number' && Number.isNaN(left) && Number.isNaN(right)) return true;
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((value, index) => equalValues(value, right[index]));
  }
  if (Object.getPrototypeOf(left) !== Object.prototype || Object.getPrototypeOf(right) !== Object.prototype) {
    return isDeepStrictEqual(left, right);
  }
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return leftKeys.length === rightKeys.length && leftKeys.every((key, index) =>
    key === rightKeys[index] &&
    equalValues((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key]),
  );
}

export class NeOperator extends BaseOperator {
  readonly name = '$ne';

  match(foundValue: unknown, queryValue: unknown): boolean {
    if (queryValue === null && foundValue === undefined) return false;
    if (equalValues(foundValue, queryValue)) return false;
    return !Array.isArray(foundValue) || !foundValue.some(value => equalValues(value, queryValue));
  }

  compare(actualValue: any, queryValue: any): boolean {
    return actualValue !== queryValue;
  }

  expression(left: any, right: any): boolean {
    return left !== right;
  }

  indexPredicate(): { predicate?: Record<string, unknown>; residual: boolean } {
    return { residual: true };
  }

  matchFieldPath(
    context: FieldPathMatchContext,
    queryValue: unknown,
    _fieldKey?: string,
  ): boolean {
    const candidates = context.values.length > 0 ? context.values : [undefined];
    const negativeCandidates = queryValue === null &&
      context.values.length === 0 &&
      context.traversedArray
      ? []
      : candidates;
    return negativeCandidates.every(value => this.match(value, queryValue));
  }
}
