import { BaseOperator } from './operator';
import { MongoServerError } from '../../errors';
import { matchesRegex } from './regex';

export class InOperator extends BaseOperator {
  readonly name = '$in';

  requiresPostLoad(queryValue: unknown): boolean {
    return Array.isArray(queryValue) &&
      queryValue.some(value => value instanceof RegExp);
  }

  validate(queryValue: unknown): asserts queryValue is unknown[] {
    if (!Array.isArray(queryValue)) {
      const error = new MongoServerError('$in needs an array');
      error.code = 2;
      throw error;
    }
    if (queryValue.some(value =>
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      !(value instanceof RegExp) &&
      Object.keys(value).some(key => key.startsWith('$'))
    )) {
      const error = new MongoServerError('cannot nest $ under $in');
      error.code = 2;
      throw error;
    }
  }

  match(foundValue: any, queryValue: any, fieldKey?: string): boolean {
    this.validate(queryValue);
    let inValues = queryValue;
    if (fieldKey === '_id') {
      inValues = inValues.map(id =>
        id === null || id === undefined || id instanceof RegExp ? id : id.toString(),
      );
    }
    if (Array.isArray(foundValue)) {
      return inValues.some((item) => foundValue.some(value => this.matchesValue(value, item)));
    }
    return inValues.some(item => this.matchesValue(foundValue, item));
  }

  compare(actualValue: any, queryValue: any): boolean {
    return Array.isArray(queryValue) ? queryValue.includes(actualValue) : false;
  }

  expression(left: any, right: any): boolean {
    return Array.isArray(right) ? right.includes(left) : false;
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
