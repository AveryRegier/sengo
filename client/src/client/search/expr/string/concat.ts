import type { ExpressionContext } from '../expressionOperator';
import { bsonTypeName, isNullish, StringExpressionOperator } from './operator';
import { expressionError } from '../expressionOperator';

type ConcatOperand = unknown[];

class ConcatExpressionOperator
  extends StringExpressionOperator<ConcatOperand> {
  readonly name = '$concat';

  protected childrenOf(operand: ConcatOperand): unknown[] {
    return operand;
  }

  protected evaluateNormalized(
    operand: ConcatOperand,
    context: ExpressionContext,
  ): unknown {
    let result = '';
    for (const expression of operand) {
      const value = context.evaluator.evaluate(
        context.document,
        expression,
        context.variables,
        true,
      );
      if (isNullish(value)) return null;
      if (typeof value !== 'string') {
        throw expressionError(
          16702,
          `$concat only supports strings, not ${bsonTypeName(value)}`,
        );
      }
      result += value;
    }
    return result;
  }

  protected normalize(operand: unknown): ConcatOperand {
    return Array.isArray(operand) ? operand : [operand];
  }
}

export const concatExpressionOperator = new ConcatExpressionOperator();
