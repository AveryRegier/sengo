import { MongoServerError } from '../../errors';
import { resolveFieldPath } from '../../util/fieldPath';
import { matchesNotExpression } from './not';
import { BaseOperator } from './operator';

type OperatorResolver = (name: string) => BaseOperator | undefined;
type Query = Record<string, unknown>;

export class ElemMatchOperator extends BaseOperator {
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
      return entries.every(([name, operand]) => {
        const operator = this.resolveOperator(name);
        return operator ? this.matchesOperator(element, operator, operand) : false;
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
    const candidates = values.length > 0 ? values : [undefined];

    if (!this.isOperatorRecord(queryValue)) {
      const equality = this.resolveOperator('$eq');
      return equality !== undefined && candidates.some(value =>
        this.matchesOperator(value, equality, queryValue));
    }

    return Object.entries(queryValue).every(([name, operand]) => {
      if (name === '$exists') return resolution.exists === Boolean(operand);

      if (name === '$not') {
        return matchesNotExpression(
          operand,
          this.resolveOperator,
          (operator, nestedOperand) =>
            candidates.some(value => this.matchesOperator(value, operator, nestedOperand)),
        );
      }

      const operator = this.resolveOperator(name);
      if (!operator) return false;
      if (name === '$ne' || name === '$nin') {
        return candidates.every(value => this.matchesOperator(value, operator, operand));
      }
      return candidates.some(value => this.matchesOperator(value, operator, operand));
    });
  }

  private matchesOperator(
    fieldValue: unknown,
    operator: BaseOperator,
    queryValue: unknown,
  ): boolean {
    if (
      operator.name === '$eq' &&
      Array.isArray(fieldValue) &&
      Array.isArray(queryValue)
    ) {
      return this.arraysEqual(fieldValue, queryValue);
    }
    return operator.match(fieldValue, queryValue);
  }

  private arraysEqual(left: unknown[], right: unknown[]): boolean {
    return left.length === right.length &&
      left.every((value, index) => {
        const other = right[index];
        return Array.isArray(value) && Array.isArray(other)
          ? this.arraysEqual(value, other)
          : value === other;
      });
  }

  private isOperatorRecord(value: unknown): value is Query {
    return this.isQuery(value) &&
      Object.keys(value).length > 0 &&
      Object.keys(value).every(key => key.startsWith('$'));
  }

  private isQuery(value: unknown): value is Query {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }
}
