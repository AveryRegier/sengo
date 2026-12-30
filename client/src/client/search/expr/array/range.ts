import type { ExpressionContext } from '../expressionOperator';
import {
  ArrayExpressionOperator,
  evaluated,
  requireInt32,
} from './operator';

type RangeOperand = [unknown, unknown, unknown?];

class RangeExpressionOperator extends ArrayExpressionOperator<RangeOperand> {
  readonly name = '$range';

  protected childrenOf(operand: RangeOperand): unknown[] {
    return operand;
  }

  protected evaluateNormalized(
    operand: RangeOperand,
    context: ExpressionContext,
  ): unknown {
    const values = evaluated(context, operand);
    const start = requireInt32(
      values[0],
      34444,
      '$range requires values to be representable as a 32-bit integer',
    );
    const end = requireInt32(
      values[1],
      34445,
      '$range requires values to be representable as a 32-bit integer',
    );
    const step = operand.length === 3
      ? requireInt32(
        values[2],
        34448,
        '$range requires values to be representable as a 32-bit integer',
      )
      : 1;
    if (step === 0) {
      return this.invalid(34449, '$range requires a non-zero step value');
    }
    const result: number[] = [];
    if ((step > 0 && start >= end) || (step < 0 && start <= end)) {
      return result;
    }
    for (
      let value = start;
      step > 0 ? value < end : value > end;
      value += step
    ) {
      result.push(value);
    }
    return result;
  }

  protected normalize(operand: unknown): RangeOperand {
    if (!Array.isArray(operand) || operand.length < 2 || operand.length > 3) {
      return this.invalid(
        28667,
        '$range takes at least 2 arguments, and at most 3',
      );
    }
    return operand as RangeOperand;
  }
}

export const rangeExpressionOperator = new RangeExpressionOperator();
