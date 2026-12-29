import { BaseOperator } from './operator';
import { expressionValuesEqual } from './queryExpression';

export class EqOperator extends BaseOperator {
  readonly name = '$eq';

  match(foundValue: any, queryValue: any): boolean {
    if (Array.isArray(foundValue)) {
      if (Array.isArray(queryValue) && arraysEqual(foundValue, queryValue)) {
        return true;
      }
      return (
        foundValue.includes(queryValue) ||
        foundValue.map((fv) => fv?.toString()).includes(queryValue?.toString())
      );
    }
    return foundValue?.toString() === queryValue?.toString();
  }

  compare(actualValue: any, queryValue: any): boolean {
    return actualValue === queryValue;
  }

  expression(left: any, right: any): boolean {
    return expressionValuesEqual(left, right);
  }

  equalityIndexPlan(queryValue: unknown) {
    if (!isEqualityValue(queryValue)) return undefined;
    return { values: [queryValue], coversExpression: true };
  }

  literalEqualityValue(queryValue: unknown) {
    return { value: queryValue };
  }

  idLookup(queryValue: unknown) {
    if (
      queryValue === undefined ||
      queryValue === null ||
      queryValue instanceof RegExp ||
      Array.isArray(queryValue)
    ) {
      return undefined;
    }
    return { kind: 'values' as const, values: Object.freeze([queryValue]) };
  }
}

function arraysEqual(left: unknown[], right: unknown[]): boolean {
  return left.length === right.length &&
    left.every((value, index) =>
      Array.isArray(value) && Array.isArray(right[index])
        ? arraysEqual(value, right[index] as unknown[])
        : value === right[index]);
}

function isEqualityValue(value: unknown): boolean {
  return value !== undefined &&
    value !== null &&
    value !== '' &&
    typeof value !== 'object';
}
