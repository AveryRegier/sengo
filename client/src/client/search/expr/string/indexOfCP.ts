import type { ExpressionContext } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import {
  bsonTypeName,
  isNullish,
  StringExpressionOperator,
} from './operator';

type IndexOfCpOperand = [unknown, unknown, unknown?, unknown?];

class IndexOfCpExpressionOperator
  extends StringExpressionOperator<IndexOfCpOperand> {
  readonly name = '$indexOfCP';

  protected childrenOf(operand: IndexOfCpOperand): unknown[] {
    return operand;
  }

  protected evaluateNormalized(
    operand: IndexOfCpOperand,
    context: ExpressionContext,
  ): unknown {
    const values = operand.map(value =>
      context.evaluator.evaluate(
        context.document,
        value,
        context.variables,
        true,
      ),
    );
    const [input, needle, startValue, endValue] = values;
    if (isNullish(input)) return null;
    this.requireString(input, 40093, 'first');
    this.requireString(needle, 40094, 'second');
    const haystack = Array.from(input);
    const search = Array.from(needle);
    const start = operand.length >= 3
      ? this.requireIndex(startValue, 40096, 40097, 'starting')
      : 0;
    const end = operand.length === 4
      ? this.requireIndex(endValue, 40096, 40097, 'ending')
      : haystack.length;
    if (start > haystack.length || end < start) return -1;
    if (search.length === 0) {
      if (operand.length === 4 && end <= start) return -1;
      return start;
    }

    for (let index = start; index + search.length <= Math.min(end, haystack.length); index++) {
      if (search.every((point, offset) => haystack[index + offset] === point)) {
        return index;
      }
    }
    return -1;
  }

  protected normalize(operand: unknown): IndexOfCpOperand {
    if (!Array.isArray(operand) || operand.length < 2 || operand.length > 4) {
      throw expressionError(
        28667,
        '$indexOfCP takes at least 2 arguments, and at most 4',
      );
    }
    return operand as IndexOfCpOperand;
  }

  private requireString(
    value: unknown,
    code: number,
    position: 'first' | 'second',
  ): asserts value is string {
    if (typeof value !== 'string') {
      throw expressionError(
        code,
        `$indexOfCP requires a string as the ${position} argument, found: ${bsonTypeName(value)}`,
      );
    }
  }

  private requireIndex(
    value: unknown,
    integralCode: number,
    nonnegativeCode: number,
    kind: 'starting' | 'ending',
  ): number {
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      throw expressionError(
        integralCode,
        `$indexOfCP requires an integral ${kind} index`,
      );
    }
    if (value < 0) {
      throw expressionError(
        nonnegativeCode,
        `$indexOfCP requires a nonnegative ${kind} index`,
      );
    }
    return value;
  }
}

export const indexOfCpExpressionOperator = new IndexOfCpExpressionOperator();
