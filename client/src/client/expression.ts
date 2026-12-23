import { getOperator } from './expr/index';
import { matchesNotExpression } from './expr/not';
import { isRegularExpression, matchesRegex, normalizeRegexExpression, validateRegexExpression } from './expr/regex';
import { resolveFieldPath } from '../util/fieldPath';

/**
 * MongoDB-like query expression operators and evaluation functions.
 * This module centralizes all comparison operator definitions and logic.
 */

/**
 * Comparison operators supported in queries and indexes.
 */
export type ComparisonOperators = {
  /** Greater than */
  $gt?: number | Date | string;
  /** Less than */
  $lt?: number | Date | string;
  /** Greater than or equal to */
  $gte?: number | Date | string;
  /** Less than or equal to */
  $lte?: number | Date | string;
  /** Equal to */
  $eq?: number | Date | string | null;
  /** Not equal to */
  $ne?: number | Date | string | null;
  /** In array */
  $in?: Array<number | Date | string | null | RegExp>;
  /** Not in array */
  $nin?: Array<number | Date | string | null | RegExp>;
  /** Field exists */
  $exists?: boolean;
  /** Negate a supported operator expression */
  $not?: Omit<ComparisonOperators, '$not'>;
  /** Array length */
  $size?: number;
  /** All elements in an array match */
  $all?: unknown[];
  /** Array element matches all criteria */
  $elemMatch?: Record<string, unknown>;
  /** BSON-like type alias or numeric type code */
  $type?: string | number | Array<string | number>;
  /** Match a string or regular expression */
  $regex?: string | RegExp;
  /** Options applied to a $regex expression */
  $options?: string;
};

/**
 * Get a comparison function for the specified operator.
 * Used for evaluating comparison operators in index entries.
 * 
 * @param op - The operator string (e.g., '$lt', '$gte', '$in')
 * @returns A function that takes (actualValue, queryValue) and returns boolean
 */
export function getComparisonFn(op: string): (a: any, b: any) => boolean {
  const operator = getOperator(op);
  if (!operator) return () => true;
  return (a, b) => operator.compare(a, b);
}

/**
 * Evaluate a comparison operator against a document field value.
 * Used for in-memory document filtering.
 * 
 * @param foundValue - The actual value from the document
 * @param queryValue - The query value (can be a primitive or an operator object)
 * @param fieldKey - The field name (used for special handling like _id)
 * @returns true if the value matches the query
 */
export function evaluateComparison(foundValue: any, queryValue: any, fieldKey?: string): boolean {
  if (isRegularExpression(queryValue)) {
    return matchesRegex(foundValue, queryValue);
  }

  if (queryValue === undefined || queryValue === null) {
    // Direct comparison for null/undefined
    return foundValue?.toString() === queryValue?.toString();
  }

  if (isOperatorObject(queryValue)) {
    validateRegexExpression(queryValue);
    return normalizeRegexExpression(queryValue)
      .every(([op, val]) => {
        const operator = getOperator(op);
        if (!operator) return false;
        return operator.match(foundValue, val, fieldKey);
      });
  }

  // Default equality check (handles arrays and primitives)
  if (Array.isArray(foundValue)) {
    return (
      foundValue.includes(queryValue) ||
      foundValue.map((fv) => fv?.toString()).includes(queryValue?.toString())
    );
  }
  return foundValue?.toString() === queryValue?.toString();
}

export function evaluateFieldPathComparison(
  document: unknown,
  fieldPath: string,
  queryValue: any,
): boolean {
  const resolution = resolveFieldPath(document, fieldPath);
  const values = resolution.values.map(value => value.value);
  const candidates = values.length > 0 ? values : [undefined];

  if (isOperatorObject(queryValue)) {
    validateRegexExpression(queryValue);
    const matchesOperator = (op: string, operand: unknown): boolean => {
      const operator = getOperator(op);
      if (!operator) return false;
      if (op === '$exists') return resolution.exists === Boolean(operand);
      if (op === '$not') {
        return matchesNotExpression(operand, getOperator, (nested, value) =>
          matchesOperator(nested.name, value));
      }
      if (op === '$ne' || op === '$nin') {
        const excludesNull = op === '$ne' ? operand === null :
          Array.isArray(operand) && operand.some(value => value === null);
        const negativeCandidates = excludesNull &&
          values.length === 0 && resolution.traversedArray ? [] : candidates;
        return negativeCandidates.every(value => operator.match(value, operand, fieldPath));
      }
      return operator.matchFieldPathValues(candidates, operand, fieldPath);
    };
    return normalizeRegexExpression(queryValue)
      .every(([op, operand]) => matchesOperator(op, operand));
  }

  return candidates.some(value => evaluateComparison(value, queryValue, fieldPath));
}

function isOperatorObject(value: any): value is Record<string, any> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).some((key) => key.startsWith('$'))
  );
}
