import { ObjectId } from 'bson';
import type {
  ExpressionContext,
  ExpressionOperator,
} from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { isRecord } from '../array/operator';

class CreateObjectIdExpressionOperator implements ExpressionOperator {
  readonly name = '$createObjectId';

  children(operand: unknown): unknown[] {
    this.validate(operand);
    return [];
  }

  evaluate(operand: unknown, _context: ExpressionContext): unknown {
    this.validate(operand);
    return new ObjectId();
  }

  validate(operand: unknown): void {
    if (!isRecord(operand) || Object.keys(operand).length !== 0) {
      throw expressionError(
        9,
        '$createObjectId only accepts the empty object as argument',
      );
    }
  }
}

export const createObjectIdExpressionOperator =
  new CreateObjectIdExpressionOperator();
