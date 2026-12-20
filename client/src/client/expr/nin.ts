import { BaseOperator } from './operator';
import { MongoServerError } from '../../errors';
import { equalValues } from './ne';

export class NinOperator extends BaseOperator {
  readonly name = '$nin';

  validate(queryValue: unknown): asserts queryValue is unknown[] {
    if (Array.isArray(queryValue)) return;
    const error = new MongoServerError('$nin needs an array');
    error.code = 2;
    throw error;
  }

  match(foundValue: unknown, queryValue: unknown, fieldKey?: string): boolean {
    this.validate(queryValue);
    if (foundValue === undefined && queryValue.some(value => value === null)) {
      return false;
    }

    const actualValues = this.actualValues(foundValue);
    return !queryValue.some(queryItem => {
      const normalizedQueryItem = fieldKey === '_id' ? this.idValue(queryItem) : queryItem;
      return actualValues.some(actual => equalValues(actual, normalizedQueryItem));
    });
  }

  compare(actualValue: unknown, queryValue: unknown): boolean {
    this.validate(queryValue);
    if (actualValue === undefined && queryValue.some(value => value === null)) {
      return false;
    }
    return !queryValue.some(value => equalValues(actualValue, value));
  }

  expression(): boolean {
    return this.notImplemented('expression');
  }

  private actualValues(foundValue: unknown): unknown[] {
    return Array.isArray(foundValue) ? [foundValue, ...foundValue] : [foundValue];
  }

  private idValue(value: unknown): unknown {
    if (value === null || value === undefined) return value;
    if (typeof value === 'object' && 'toString' in value) {
      return value.toString();
    }
    return value;
  }
}
