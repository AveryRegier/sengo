import { BaseOperator } from './operator';

export class AllOperator extends BaseOperator {
  readonly name = '$all';

  match(fieldValue: unknown, queryValues: unknown[]): boolean {
    if (!Array.isArray(queryValues) || queryValues.length === 0) {
      return false;
    }

    if (!Array.isArray(fieldValue)) {
      return queryValues.length === 1 && valuesEqual(fieldValue, queryValues[0]);
    }

    return queryValues.every(queryValue =>
      valuesEqual(fieldValue, queryValue) ||
      fieldValue.some((fieldElement: unknown) => valuesEqual(fieldElement, queryValue)),
    );
  }

  compare(_fieldValue: unknown, _queryValues: unknown[]): boolean {
    this.notImplemented('index comparison');
  }

  expression(fieldValue: unknown, queryValues: unknown[]): boolean {
    return this.match(fieldValue, queryValues);
  }
}

function valuesEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;

  if (left instanceof Date && right instanceof Date) {
    return left.getTime() === right.getTime();
  }

  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => valuesEqual(value, right[index]));
  }

  if (
    left === null ||
    right === null ||
    typeof left !== 'object' ||
    typeof right !== 'object'
  ) {
    return false;
  }

  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return leftKeys.length === rightKeys.length &&
    leftKeys.every((key, index) =>
      key === rightKeys[index] &&
      valuesEqual(
        (left as Record<string, unknown>)[key],
        (right as Record<string, unknown>)[key],
      ),
    );
}