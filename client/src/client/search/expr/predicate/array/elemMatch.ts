import { MongoServerError } from '../../../../../errors';
import { resolveFieldPath } from '../../../../../util/fieldPath';
import { isOperatorRecord, type OperatorResolver, BaseOperator } from '../operator';
import { normalizeRegexExpression } from '../regex';

type Query = Record<string, unknown>;

export class ElemMatchOperator extends BaseOperator<unknown[], Query> {
  readonly name = '$elemMatch';
  readonly canApplyAt = 'postLoad' as const;

  constructor(private readonly resolveOperator: OperatorResolver) {
    super();
  }

  validate(queryValue: unknown): asserts queryValue is Query {
    if (
      queryValue === null ||
      typeof queryValue !== 'object' ||
      Array.isArray(queryValue)
    ) {
      const error = new MongoServerError('$elemMatch needs an Object');
      error.code = 2;
      throw error;
    }
  }

  match(fieldValue: unknown, queryValue: unknown): boolean {
    this.validate(queryValue);
    if (!Array.isArray(fieldValue)) return false;

    return fieldValue.some(element => this.matchesElement(element, queryValue));
  }

  compare(): boolean {
    return this.notImplemented('index comparison');
  }

  expression(fieldValue: unknown, queryValue: unknown): boolean {
    return this.match(fieldValue, queryValue);
  }

  private matchesElement(element: unknown, criteria: Query): boolean {
    const entries = Object.entries(criteria);
    if (entries.length === 0) {
      return element !== null &&
        (typeof element === 'object' || Array.isArray(element));
    }

    if (entries.every(([name]) => name.startsWith('$'))) {
      if (entries.some(([name]) => name === '$and' || name === '$or' || name === '$nor')) {
        return this.matchesQuery(element, criteria);
      }
      return normalizeRegexExpression(criteria).every(([name, operand]) => {
        const operator = this.resolveOperator(name);
        return operator?.match(element, operand) === true;
      });
    }

    return this.matchesQuery(element, criteria);
  }

  private matchesQuery(element: unknown, query: Query): boolean {
    if (element === null || typeof element !== 'object') return false;

    return Object.entries(query).every(([field, value]) => {
      if (field === '$and') {
        return Array.isArray(value) &&
          value.length > 0 &&
          value.every(clause => this.isQuery(clause) && this.matchesQuery(element, clause));
      }
      if (field === '$or') {
        return Array.isArray(value) &&
          value.some(clause => this.isQuery(clause) && this.matchesQuery(element, clause));
      }
      if (field === '$nor') {
        return Array.isArray(value) &&
          value.length > 0 &&
          value.every(clause => this.isQuery(clause) && !this.matchesQuery(element, clause));
      }
      return this.matchesElementField(element, field, value);
    });
  }

  private matchesElementField(element: object, field: string, queryValue: unknown): boolean {
    const resolution = resolveFieldPath(element, field);
    const values = resolution.values.map(value => value.value);

    if (!isOperatorRecord(queryValue)) {
      const equality = this.resolveOperator('$eq');
      return equality?.matchFieldPath({
        values,
        exists: resolution.exists,
        traversedArray: resolution.traversedArray,
      }, queryValue, field) === true;
    }

    return normalizeRegexExpression(queryValue).every(([name, operand]) => {
      const operator = this.resolveOperator(name);
      return operator?.matchFieldPath({
        values,
        exists: resolution.exists,
        traversedArray: resolution.traversedArray,
      }, operand, field) === true;
    });
  }

  private isQuery(value: unknown): value is Query {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }
}
