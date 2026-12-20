import { MongoServerError } from '../../errors';
import { BaseOperator } from './operator';

export class SizeOperator extends BaseOperator {
  readonly name = '$size';
  readonly canApplyAt = 'postLoad' as const;

  validate(queryValue: unknown): asserts queryValue is number {
    if (typeof queryValue !== 'number') {
      this.throwInvalidOperand('$size requires a number');
    }
    if (!Number.isInteger(queryValue)) {
      this.throwInvalidOperand('$size requires an integer');
    }
    if (queryValue < 0) {
      this.throwInvalidOperand('$size requires a non-negative number');
    }
  }

  match(fieldValue: unknown, queryValue: unknown): boolean {
    this.validate(queryValue);
    return Array.isArray(fieldValue) && fieldValue.length === queryValue;
  }

  compare(): boolean {
    return this.notImplemented('index comparison');
  }

  expression(fieldValue: unknown, queryValue: unknown): boolean {
    return this.match(fieldValue, queryValue);
  }

  private throwInvalidOperand(message: string): never {
    const error = new MongoServerError(message);
    error.code = 2;
    throw error;
  }
}
