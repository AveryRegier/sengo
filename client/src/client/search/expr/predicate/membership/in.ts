import { BaseOperator } from '../operator';
import { matchesRegex } from '../regex';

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
      inValues = inValues.map(id => this.normalizeIdValue(id, true));
      actualValue = this.normalizeIdValue(actualValue, true);
    }
    if (Array.isArray(actualValue)) {
      return inValues.some((item) => actualValue.some(value => this.matchesValue(value, item)));
    }
    return inValues.some(item => this.matchesValue(actualValue, item));
  }

  compare(actualValue: any, queryValue: any): boolean {
    return Array.isArray(queryValue) ? queryValue.includes(actualValue) : false;
  }

  expression(left: any, right: any): boolean {
    return Array.isArray(right) ? right.includes(left) : false;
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

  private matchesValue(foundValue: unknown, queryValue: unknown): boolean {
    if (queryValue instanceof RegExp) return matchesRegex(foundValue, queryValue);
    return foundValue === queryValue ||
      (typeof foundValue === 'number' &&
        typeof queryValue === 'number' &&
        Number.isNaN(foundValue) &&
        Number.isNaN(queryValue));
  }
}

function isIndexableEqualityValue(value: unknown): boolean {
  return value !== undefined &&
    value !== null &&
    value !== '' &&
    typeof value !== 'object' &&
    !Array.isArray(value);
}
