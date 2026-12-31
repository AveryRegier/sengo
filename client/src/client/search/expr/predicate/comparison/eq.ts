import {
  ComparisonOperator,
  expressionValuesEqual,
} from './operator';
import {
  bsonValueEquals,
  normalizeSengoId,
} from '../../../../../util/bsonValue';
import type {
  IndexEffect,
  OperatorIndexCandidateContext,
  OperatorIndexEffectContext,
} from '../operator';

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

  canContributeIndexCandidates(
    context: OperatorIndexCandidateContext,
  ): boolean {
    return !Array.isArray(context.queryValue);
  }

  indexEffect(context: OperatorIndexEffectContext): IndexEffect {
    if (Array.isArray(context.queryValue)) return { kind: 'none' };
    return super.indexEffect(context);
  }

  protected hasExactIndexEffect(
    context: OperatorIndexEffectContext,
  ): boolean {
    const selectedIndex = context.selectedIndex!;
    const finalField = selectedIndex.fields[selectedIndex.fields.length - 1];
    if (selectedIndex.unique) return true;
    if (
      selectedIndex.fields.length > 1 &&
      context.fieldKey === finalField
    ) {
      return true;
    }
    return hasCollisionFreeStringKey(context.queryValue);
  }
}

function hasCollisionFreeStringKey(value: unknown): boolean {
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

function valuesEqualIncludingMissing(left: unknown, right: unknown): boolean {
  return left == null && right == null || bsonValueEquals(left, right);
}

function isEqualityValue(value: unknown): boolean {
  return value !== undefined &&
    value !== null &&
    value !== '' &&
    typeof value !== 'object';
}
