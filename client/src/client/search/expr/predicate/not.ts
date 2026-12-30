import { MongoServerError } from '../../../../errors';
import { BaseOperator } from './operator';
import type { FieldPathMatchContext, OperatorResolver } from './operator';
import { isRegularExpression, normalizeRegexExpression } from './regex';

export function validateNotExpression(value: unknown): asserts value is Record<string, unknown> {
  if (isRegularExpression(value)) return;
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length === 0 ||
    Object.keys(value).some(operator => !operator.startsWith('$'))
  ) {
    throw predicateError('$not requires a non-empty operator expression', 2);
  }
}

export function matchesNotExpression(
  value: unknown,
  resolveOperator: OperatorResolver,
  matches: (operator: BaseOperator, operand: unknown) => boolean,
): boolean {
  validateNotExpression(value);
  const entries = isRegularExpression(value)
    ? [ ['$regex', value] as [string, unknown] ]
    : normalizeRegexExpression(value);
  return !entries.every(([name, operand]) => {
    const operator = name === '$not' ? undefined : resolveOperator(name);
    if (!operator) {
      throw predicateError(`$not does not support operator ${name} in Sengo`, 2);
    }
    return matches(operator, operand);
  });
}

export function getNotIndexPredicate(value: unknown): { $eq: string | number | boolean } | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const expression = (value as Record<string, unknown>).$not;
  if (!expression || typeof expression !== 'object' || Array.isArray(expression)) return undefined;
  const entries = Object.entries(expression);
  if (entries.length !== 1 || entries[0][0] !== '$ne') return undefined;
  // Null and empty strings may be absent from non-unique indexes.
  const operand = entries[0][1];
  if (typeof operand === 'string' && operand.length > 0) return { $eq: operand };
  if (typeof operand === 'number' && Number.isFinite(operand)) return { $eq: operand };
  if (typeof operand === 'boolean') return { $eq: operand };
  return undefined;
}

export class NotOperator extends BaseOperator<
  unknown,
  Record<string, unknown> | RegExp
> {
  readonly name = '$not';

  constructor(private readonly resolveOperator: OperatorResolver) {
    super();
  }

  validate(queryValue: unknown): void {
    validateNotExpression(queryValue);
    const entries = isRegularExpression(queryValue)
      ? [ ['$regex', queryValue] as [string, unknown] ]
      : normalizeRegexExpression(queryValue as Record<string, unknown>);
    for (const [name, operand] of entries) {
      if (name === '$not') {
        throw predicateError('$not does not support operator $not in Sengo', 2);
      }
      const operator = this.resolveOperator(name);
      if (!operator) {
        throw predicateError(`$not does not support operator ${name} in Sengo`, 2);
      }
      operator.validate(operand);
    }
  }

  indexPredicate(
    _expression: Record<string, unknown>,
    queryValue: unknown,
    fieldKey?: string,
  ): { predicate?: Record<string, unknown>; residual: boolean } {
    const predicate = fieldKey === '_id'
      ? getNotIndexPredicate({ $not: queryValue })
      : undefined;
    return {
      ...(predicate ? { predicate } : {}),
      residual: true,
    };
  }

  indexPrefilterNote(
    indexValue: unknown,
    expression: Record<string, unknown>,
  ): string | undefined {
    const predicate = getNotIndexPredicate(expression);
    if (
      predicate === undefined ||
      indexValue === null ||
      typeof indexValue !== 'object' ||
      Array.isArray(indexValue)
    ) {
      return undefined;
    }
    const indexedEq = (indexValue as Record<string, unknown>).$eq;
    return indexedEq === predicate.$eq
      ? 'equality index narrowed candidates; original $not filtered after load'
      : undefined;
  }

  match(foundValue: unknown, queryValue: unknown, fieldKey?: string): boolean {
    return matchesNotExpression(queryValue, this.resolveOperator, (operator, value) =>
      operator.match(foundValue, value, fieldKey));
  }

  compare(): boolean {
    return true;
  }

  expression(): boolean {
    return this.notImplemented('expression');
  }

  requiresPostLoad(queryValue: unknown): boolean {
    if (isRegularExpression(queryValue)) return true;
    if (
      queryValue === null ||
      typeof queryValue !== 'object' ||
      Array.isArray(queryValue)
    ) {
      return false;
    }
    return normalizeRegexExpression(queryValue as Record<string, unknown>).some(([name, operand]) => {
      const operator = this.resolveOperator(name);
      return operator?.requiresPostLoad(operand) === true;
    });
  }

  matchFieldPath(
    context: FieldPathMatchContext,
    queryValue: unknown,
    fieldKey?: string,
  ): boolean {
    return matchesNotExpression(
      queryValue,
      this.resolveOperator,
      (operator, operand) => operator.matchFieldPath(context, operand, fieldKey),
    );
  }
}

function predicateError(message: string, code: number): MongoServerError {
  const error = new MongoServerError(message);
  error.code = code;
  return error;
}
