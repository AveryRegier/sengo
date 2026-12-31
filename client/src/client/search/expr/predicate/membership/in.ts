import { BaseOperator } from '../operator';
import type { OperatorIndexEffectContext } from '../operator';
import { matchesRegex } from '../regex';
import {
  bsonValueEquals,
  normalizeSengoId,
} from '../../../../../util/bsonValue';
import { areCollisionFreeNonUniqueLookupValues } from '../indexLookupExactness';

export class InOperator extends BaseOperator<unknown, unknown[]> {
  readonly name = '$in';

  requiresPostLoad(queryValue: unknown[]): boolean {
    return this.containsRegularExpression(queryValue);
  }

  validate(queryValue: unknown): asserts queryValue is unknown[] {
    this.validateArrayOperand(queryValue);
  }

  match(foundValue: any, queryValue: any, fieldKey?: string): boolean {
    this.validate(queryValue);
    let inValues = queryValue;
    let actualValue = foundValue;
    if (fieldKey === '_id') {
      inValues = inValues.map(normalizeSengoId);
      actualValue = normalizeSengoId(actualValue);
    }
    if (Array.isArray(actualValue)) {
      return inValues.some((item) => actualValue.some(value => this.matchesValue(value, item)));
    }
    return inValues.some(item => this.matchesValue(actualValue, item));
  }

  compare(actualValue: any, queryValue: any): boolean {
    return Array.isArray(queryValue)
      ? queryValue.some(value => bsonValueEquals(actualValue, value))
      : false;
  }

  expression(left: any, right: any): boolean {
    return Array.isArray(right)
      ? right.some(value => bsonValueEquals(left, value))
      : false;
  }

  equalityIndexPlan(queryValue: unknown) {
    if (!Array.isArray(queryValue) || queryValue.length === 0 ||
        queryValue.some(value => !isIndexableEqualityValue(value))) {
      return undefined;
    }
    return { values: queryValue, coversExpression: true };
  }

  idLookup(queryValue: unknown) {
    if (!Array.isArray(queryValue) ||
        queryValue.some(value => value === undefined || value === null || value instanceof RegExp)) {
      return undefined;
    }
    return { kind: 'values' as const, values: Object.freeze([...queryValue]) };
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
    return Array.isArray(context.queryValue) &&
      areCollisionFreeNonUniqueLookupValues(context.queryValue);
  }

  private matchesValue(foundValue: unknown, queryValue: unknown): boolean {
    if (queryValue instanceof RegExp) return matchesRegex(foundValue, queryValue);
    return bsonValueEquals(foundValue, queryValue);
  }
}

function isIndexableEqualityValue(value: unknown): boolean {
  return value !== undefined &&
    value !== null &&
    value !== '' &&
    typeof value !== 'object' &&
    !Array.isArray(value);
}
