import type { ExpressionContext } from '../expressionOperator';
import {
  ArrayExpressionOperator,
  compareUnknown,
  evaluateExpression,
  fieldValue,
  isRecord,
  requireArray,
} from './operator';

type SortArrayOperand = { input: unknown; sortBy: unknown };

class SortArrayExpressionOperator
  extends ArrayExpressionOperator<SortArrayOperand> {
  readonly name = '$sortArray';

  protected childrenOf(operand: SortArrayOperand): unknown[] {
    return [operand.input, operand.sortBy];
  }

  protected evaluateNormalized(
    operand: SortArrayOperand,
    context: ExpressionContext,
  ): unknown {
    const input = evaluateExpression(context, operand.input);
    if (input === null || input === undefined) return null;
    requireArray(input, 2942504, 'input to $sortArray must be an array');
    const sortBy = evaluateExpression(context, operand.sortBy);
    return [...input].sort((left, right) => {
      if (typeof sortBy === 'number') {
        if (sortBy !== 1 && sortBy !== -1) {
          return this.invalid(
            2942506,
            '$sortArray sortBy must be either 1 or -1',
          );
        }
        return compareUnknown(left, right) * sortBy;
      }
      if (!isRecord(sortBy)) {
        return this.invalid(
          2942506,
          '$sortArray sortBy must be either 1 or -1',
        );
      }
      for (const [field, direction] of Object.entries(sortBy)) {
        if (direction !== 1 && direction !== -1) {
          return this.invalid(
            2942506,
            '$sortArray sortBy must be either 1 or -1',
          );
        }
        const comparison = compareUnknown(
          fieldValue(left, field),
          fieldValue(right, field),
        );
        if (comparison !== 0) return comparison * (direction as number);
      }
      return 0;
    });
  }

  protected normalize(operand: unknown): SortArrayOperand {
    if (!isRecord(operand)) {
      return this.invalid(2942502, '$sortArray requires an object argument');
    }
    if (!Object.prototype.hasOwnProperty.call(operand, 'input')) {
      return this.invalid(
        2942502,
        "$sortArray requires 'input' to be specified",
      );
    }
    if (!Object.prototype.hasOwnProperty.call(operand, 'sortBy')) {
      return this.invalid(
        2942503,
        "$sortArray requires 'sortBy' to be specified",
      );
    }
    if (
      typeof operand.sortBy === 'number' &&
      operand.sortBy !== 1 &&
      operand.sortBy !== -1
    ) {
      return this.invalid(
        2942506,
        '$sortArray sortBy must be either 1 or -1',
      );
    }
    return operand as SortArrayOperand;
  }
}

export const sortArrayExpressionOperator =
  new SortArrayExpressionOperator();
