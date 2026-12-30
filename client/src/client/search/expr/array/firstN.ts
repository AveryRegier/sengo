import type { ExpressionContext } from '../expressionOperator';
import {
  ArrayExpressionOperator,
  evaluated,
  isRecord,
  requireArray,
  requireInt32,
} from './operator';

type ArrayNOperand = { input: unknown; n: unknown };

class FirstNExpressionOperator
  extends ArrayExpressionOperator<ArrayNOperand> {
  readonly name = '$firstN';

  protected childrenOf(operand: ArrayNOperand): unknown[] {
    return [operand.input, operand.n];
  }

  protected evaluateNormalized(
    operand: ArrayNOperand,
    context: ExpressionContext,
  ): unknown {
    const [input, nValue] = evaluated(context, [operand.input, operand.n]);
    if (input === null || input === undefined) return null;
    requireArray(input, 5788200, 'Input must be an array');
    const n = requireInt32(
      nValue,
      5787903,
      "'n' must be of integral type",
    );
    if (n <= 0) {
      return this.invalid(5787908, "'n' must be greater than 0");
    }
    return input.slice(0, n);
  }

  protected normalize(operand: unknown): ArrayNOperand {
    if (!isRecord(operand)) {
      return this.invalid(5787905, '$firstN requires an object argument');
    }
    if (!Object.prototype.hasOwnProperty.call(operand, 'input')) {
      return this.invalid(5787904, "Missing value for 'input'");
    }
    if (!Object.prototype.hasOwnProperty.call(operand, 'n')) {
      return this.invalid(5787906, "Missing value for 'n'");
    }
    return operand as ArrayNOperand;
  }
}

export const firstNExpressionOperator = new FirstNExpressionOperator();
