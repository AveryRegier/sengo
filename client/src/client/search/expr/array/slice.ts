import type { ExpressionContext } from '../expressionOperator';
import {
  ArrayExpressionOperator,
  evaluated,
  requireArray,
  requireInt32,
} from './operator';

type SliceOperand = [unknown, unknown, unknown?];

class SliceExpressionOperator extends ArrayExpressionOperator<SliceOperand> {
  readonly name = '$slice';

  protected childrenOf(operand: SliceOperand): unknown[] {
    return operand;
  }

  protected evaluateNormalized(
    operand: SliceOperand,
    context: ExpressionContext,
  ): unknown {
    const [input, first, second] = evaluated(context, operand);
    if (
      input === null ||
      input === undefined ||
      first === null ||
      first === undefined ||
      (operand.length === 3 && (second === null || second === undefined))
    ) {
      return null;
    }
    requireArray(
      input,
      28724,
      'First argument to $slice must be an array',
    );
    if (operand.length === 2) {
      const count = requireInt32(
        first,
        28726,
        "Second argument to $slice can't be represented as a 32-bit integer",
      );
      return count >= 0 ? input.slice(0, count) : input.slice(count);
    }

    const position = requireInt32(
      first,
      28727,
      "Second argument to $slice can't be represented as a 32-bit integer",
    );
    const count = requireInt32(
      second,
      28729,
      'Third argument to $slice must be positive',
    );
    if (count <= 0) {
      return this.invalid(28729, 'Third argument to $slice must be positive');
    }
    const start = Math.min(
      input.length,
      position < 0 ? Math.max(0, input.length + position) : Math.max(0, position),
    );
    if (position > input.length && input.length > 0) return undefined;
    return input.slice(start, start + count);
  }

  protected normalize(operand: unknown): SliceOperand {
    if (!Array.isArray(operand) || operand.length < 2 || operand.length > 3) {
      return this.invalid(
        28667,
        'Expression $slice takes at least 2 arguments, and at most 3',
      );
    }
    return operand as SliceOperand;
  }
}

export const sliceExpressionOperator = new SliceExpressionOperator();
