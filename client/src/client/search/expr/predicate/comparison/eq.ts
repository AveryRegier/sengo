import {
  ComparisonOperator,
  expressionValuesEqual,
} from './operator';
import {
  bsonValueEquals,
  normalizeSengoId,
} from '../../../../../util/bsonValue';

export class EqOperator extends ComparisonOperator<unknown> {
  readonly name = '$eq';

  match(foundValue: unknown, queryValue: unknown, fieldKey?: string): boolean {
    if (fieldKey === '_id') {
      foundValue = normalizeSengoId(foundValue);
      queryValue = normalizeSengoId(queryValue);
    }
    if (Array.isArray(foundValue)) {
      if (Array.isArray(queryValue) && bsonValueEquals(foundValue, queryValue)) {
        return true;
      }
      return foundValue.some(value =>
        valuesEqualIncludingMissing(value, queryValue),
      );
    }
    return valuesEqualIncludingMissing(foundValue, queryValue);
  }

  protected compareValues(left: unknown, right: unknown): boolean {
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

function valuesEqualIncludingMissing(left: unknown, right: unknown): boolean {
  return left == null && right == null || bsonValueEquals(left, right);
}

function isEqualityValue(value: unknown): boolean {
  return value !== undefined &&
    value !== null &&
    value !== '' &&
    typeof value !== 'object';
}
