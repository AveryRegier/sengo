import type { ExpressionContext } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import {
  byteIndex,
  isUtf8Boundary,
  StringArgumentsOperator,
} from './compatibilityArguments';
import { requireString } from './operator';

class SubstrBytesExpressionOperator extends StringArgumentsOperator {
  readonly name = '$substrBytes';

  protected arguments(operand: unknown): unknown[] {
    if (!Array.isArray(operand) || operand.length !== 3) {
      throw expressionError(16020, 'Expression $substrBytes takes exactly 3 arguments');
    }
    return operand;
  }

  protected evaluateArguments(args: unknown[], context: ExpressionContext): unknown {
    const [rawInput, rawStart, rawLength] = args.map(value => context.evaluate(value));
    if (rawInput == null) return '';
    requireString(rawInput, this.name, 28660);
    const start = byteIndex(rawStart, 28661);
    const length = byteIndex(rawLength, 28662);
    const bytes = Buffer.from(rawInput, 'utf8');
    const end = Math.min(start + length, bytes.length);
    if (!isUtf8Boundary(bytes, start)) {
      throw expressionError(28656, 'starting index is a UTF-8 continuation byte');
    }
    if (!isUtf8Boundary(bytes, end)) {
      throw expressionError(28657, 'ending index is in the middle of a UTF-8 character');
    }
    return bytes.subarray(start, end).toString('utf8');
  }
}

export const substrBytesExpressionOperator = new SubstrBytesExpressionOperator();
