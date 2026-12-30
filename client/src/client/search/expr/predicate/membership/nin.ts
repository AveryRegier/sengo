import { BaseOperator } from '../operator';
import type { FieldPathMatchContext } from '../operator';
import { equalValues } from '../comparison/ne';
import { isRegularExpression, matchesRegex } from '../regex';
import { normalizeSengoId } from '../../../../../util/bsonValue';

export class NinOperator extends BaseOperator<unknown, unknown[]> {
  readonly name = '$nin';

  requiresPostLoad(queryValue: unknown[]): boolean {
    return this.containsRegularExpression(queryValue);
  }

  validate(queryValue: unknown): asserts queryValue is unknown[] {
    this.validateArrayOperand(queryValue);
  }

  match(foundValue: unknown, queryValue: unknown, fieldKey?: string): boolean {
    this.validate(queryValue);
    if (foundValue === undefined && queryValue.some(value => value === null)) {
      return false;
    }

    const actualValues = this.actualValues(foundValue);
    return !queryValue.some(queryItem => {
      const normalizedQueryItem = fieldKey === '_id'
        ? normalizeSengoId(queryItem)
        : queryItem;
      return actualValues.some(actual => {
        const normalizedActual = fieldKey === '_id'
          ? normalizeSengoId(actual)
          : actual;
        return isRegularExpression(normalizedQueryItem)
          ? matchesRegex(normalizedActual, normalizedQueryItem)
          : equalValues(normalizedActual, normalizedQueryItem);
      });
    });
  }

  compare(actualValue: unknown, queryValue: unknown): boolean {
    this.validate(queryValue);
    if (actualValue === undefined && queryValue.some(value => value === null)) {
      return false;
    }
    return !queryValue.some(value => isRegularExpression(value)
      ? matchesRegex(actualValue, value)
      : equalValues(actualValue, value));
  }

  expression(): boolean {
    return this.notImplemented('expression');
  }

  matchFieldPath(
    context: FieldPathMatchContext,
    queryValue: unknown,
    fieldKey?: string,
  ): boolean {
    const candidates = context.values.length > 0 ? context.values : [undefined];
    const excludesNull = Array.isArray(queryValue) &&
      queryValue.some(value => value === null);
    const negativeCandidates = excludesNull &&
      context.values.length === 0 &&
      context.traversedArray
      ? []
      : candidates;
    return negativeCandidates.every(value => this.match(value, queryValue, fieldKey));
  }

  private actualValues(foundValue: unknown): unknown[] {
    return Array.isArray(foundValue) ? [foundValue, ...foundValue] : [foundValue];
  }

}
