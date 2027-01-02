import type { ExpressionContext } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { byteIndex, StringArgumentsOperator } from './compatibilityArguments';
import { requireString } from './operator';

class IndexOfBytesExpressionOperator extends StringArgumentsOperator {
  readonly name = '$indexOfBytes';

  protected evaluateArguments(args: unknown[], context: ExpressionContext): unknown {
    const [rawInput, rawSearch, rawStart, rawEnd] = args.map(value => context.evaluate(value));
    if (rawInput == null || rawSearch == null) return null;
    requireString(rawInput, this.name, 40095);
    requireString(rawSearch, this.name, 40096);
    const input = Buffer.from(rawInput, 'utf8');
    const search = Buffer.from(rawSearch, 'utf8');
    const start = rawStart === undefined ? 0 : byteIndex(rawStart, 40097);
    const end = rawEnd === undefined ? input.length : byteIndex(rawEnd, 40098);
    if (end < start) {
      throw expressionError(40099, 'end index must be greater than or equal to start index');
    }
    const index = input.subarray(start, end).indexOf(search);
    return index < 0 ? -1 : start + index;
  }
}

export const indexOfBytesExpressionOperator = new IndexOfBytesExpressionOperator();
