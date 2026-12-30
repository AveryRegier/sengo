import { BaseOperator } from '../operator';
import { isOperatorRecord, type OperatorResolver } from '../operator';

export class AllOperator extends BaseOperator<unknown, unknown[]> {
  readonly name = '$all';
  readonly canApplyAt = 'postLoad' as const;

  constructor(private readonly resolveOperator: OperatorResolver) {
    super();
  }

  validate(queryValues: unknown): asserts queryValues is unknown[] {
    this.validateArrayOperand(queryValues, { allowOperatorValues: true });
  }

  match(fieldValue: unknown, queryValues: unknown): boolean {
    this.validate(queryValues);
    if (queryValues.length === 0) {
      return false;
    }

    if (!Array.isArray(fieldValue)) {
      return queryValues.every(queryValue => this.matchesValue(fieldValue, queryValue));
    }

    return queryValues.every(queryValue =>
      this.matchesValue(fieldValue, queryValue) ||
      fieldValue.some((fieldElement: unknown) => this.matchesValue(fieldElement, queryValue)),
    );
  }

  matchFieldPathValues(fieldValues: unknown[], queryValues: unknown): boolean {
    if (fieldValues.length <= 1) {
      return this.match(fieldValues[0], queryValues);
    }
    return this.match(fieldValues, queryValues);
  }

  compare(): boolean {
    this.notImplemented('index comparison');
  }

  expression(fieldValue: unknown, queryValues: unknown): boolean {
    return this.match(fieldValue, queryValues);
  }

  private matchesValue(fieldValue: unknown, queryValue: unknown): boolean {
    if (!isOperatorRecord(queryValue)) {
      return valuesEqual(fieldValue, queryValue);
    }

    return Object.entries(queryValue).every(([name, operand]) => {
      const operator = this.resolveOperator(name);
      return operator !== undefined && operator.match(fieldValue, operand);
    });
  }

}

function valuesEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if ((left === undefined && right === null) ||
      (left === null && right === undefined)) return true;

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