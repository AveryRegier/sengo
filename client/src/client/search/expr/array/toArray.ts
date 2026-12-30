import type { ExpressionContext } from '../expressionOperator';
import { bsonTypeName } from '../string/operator';
import {
  ArrayExpressionOperator,
  evaluated,
  requireUnaryOperand,
} from './operator';

class ToArrayExpressionOperator
  extends ArrayExpressionOperator<[unknown]> {
  readonly name = '$toArray';

  protected childrenOf(operand: [unknown]): unknown[] {
    return operand;
  }

  protected evaluateNormalized(
    operand: [unknown],
    context: ExpressionContext,
  ): unknown {
    const input = evaluated(context, operand)[0];
    if (input === null || input === undefined) return null;
    if (typeof input !== 'string') {
      return this.invalid(
        241,
        `Unsupported conversion from ${bsonTypeName(input)} to array`,
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(input);
    } catch {
      return this.invalid(241, "Input doesn't represent valid JSON");
    }
    if (!Array.isArray(parsed)) {
      return this.invalid(
        241,
        "Input doesn't match expected type 'array'",
      );
    }
    return parsed;
  }

  protected normalize(operand: unknown): [unknown] {
    return requireUnaryOperand(operand, this.name);
  }
}

export const toArrayExpressionOperator = new ToArrayExpressionOperator();
