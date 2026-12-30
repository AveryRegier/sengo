import type { FieldPathMatchContext } from '../operator';
import { ComparisonOperator } from './operator';
import {
  bsonValueEquals,
  normalizeSengoId,
} from '../../../../../util/bsonValue';

export function equalValues(left: unknown, right: unknown): boolean {
  return bsonValueEquals(left, right);
}

export class NeOperator extends ComparisonOperator<unknown> {
  readonly name = '$ne';

  match(foundValue: unknown, queryValue: unknown, fieldKey?: string): boolean {
    if (fieldKey === '_id') {
      foundValue = normalizeSengoId(foundValue);
      queryValue = normalizeSengoId(queryValue);
    }
    if (queryValue === null && foundValue === undefined) return false;
    if (equalValues(foundValue, queryValue)) return false;
    return !Array.isArray(foundValue) || !foundValue.some(value => equalValues(value, queryValue));
  }

  protected compareValues(left: unknown, right: unknown): boolean {
    return !equalValues(left, right);
  }

  indexPredicate(): { predicate?: Record<string, unknown>; residual: boolean } {
    return { residual: true };
  }

  matchFieldPath(
    context: FieldPathMatchContext,
    queryValue: unknown,
    fieldKey?: string,
  ): boolean {
    const candidates = context.values.length > 0 ? context.values : [undefined];
    const negativeCandidates = queryValue === null &&
      context.values.length === 0 &&
      context.traversedArray
      ? []
      : candidates;
    return negativeCandidates.every(value => this.match(value, queryValue, fieldKey));
  }
}
