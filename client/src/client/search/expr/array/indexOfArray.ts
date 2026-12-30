import type { ExpressionContext } from '../expressionOperator';
import { bsonValueEquals } from '../../../../util/bsonValue';
import {
  ArrayExpressionOperator,
  evaluated,
  requireArray,
  requireInt32,
} from './operator';

type IndexOfArrayOperand = [unknown, unknown, unknown?, unknown?];

class IndexOfArrayExpressionOperator
  extends ArrayExpressionOperator<IndexOfArrayOperand> {
  readonly name = '$indexOfArray';

  protected childrenOf(operand: IndexOfArrayOperand): unknown[] {
    return operand;
  }

  protected evaluateNormalized(
    operand: IndexOfArrayOperand,
    context: ExpressionContext,
  ): unknown {
    const values = evaluated(context, operand);
    const [input, search, startValue, endValue] = values;
    if (input === null || input === undefined) return null;
    requireArray(
      input,
      40090,
      '$indexOfArray requires an array as a first argument',
    );
    const start = operand.length >= 3
      ? requireInt32(
        startValue,
        9711602,
        '$indexOfArray requires an integral starting index',
      )
      : 0;
    if (start < 0) {
      return this.invalid(
        9711601,
        '$indexOfArray requires a nonnegative starting index',
      );
    }
    const end = operand.length === 4
      ? requireInt32(
        endValue,
        9711600,
        '$indexOfArray requires an integral ending index',
      )
      : input.length;
    if (start >= end) return -1;
    const found = input.findIndex((value, index) =>
      index >= start && index < end && bsonValueEquals(value, search),
    );
    return found;
  }

  protected normalize(operand: unknown): IndexOfArrayOperand {
    if (!Array.isArray(operand) || operand.length < 2 || operand.length > 4) {
      return this.invalid(
        28667,
        '$indexOfArray takes at least 2 arguments, and at most 4',
      );
    }
    return operand as IndexOfArrayOperand;
  }
}

export const indexOfArrayExpressionOperator =
  new IndexOfArrayExpressionOperator();
