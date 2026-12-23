import { MongoInvalidArgumentError } from '../../errors';
import { BaseOperator } from './operator';
import { isRegularExpression, normalizeRegexExpression } from './regex';

type OperatorResolver = (name: string) => BaseOperator | undefined;

export function validateNotExpression(value: unknown): asserts value is Record<string, unknown> {
  if (isRegularExpression(value)) return;
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length === 0 ||
    Object.keys(value).some(operator => !operator.startsWith('$'))
  ) {
    throw new MongoInvalidArgumentError('$not requires a non-empty operator expression');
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
      throw new MongoInvalidArgumentError(`$not does not support operator ${name} in Sengo`);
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

export class NotOperator extends BaseOperator {
  readonly name = '$not';

  constructor(private readonly resolveOperator: OperatorResolver) {
    super();
  }

  match(foundValue: any, queryValue: any, fieldKey?: string): boolean {
    return matchesNotExpression(queryValue, this.resolveOperator, (operator, value) =>
      operator.match(foundValue, value, fieldKey));
  }

  compare(): boolean {
    return true;
  }

  expression(): boolean {
    return this.notImplemented('expression');
  }
}
