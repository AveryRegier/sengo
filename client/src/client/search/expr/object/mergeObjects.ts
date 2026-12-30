import type { ExpressionContext } from '../expressionOperator';
import {
  ArrayExpressionOperator,
  isRecord,
} from '../array/operator';

class MergeObjectsExpressionOperator
  extends ArrayExpressionOperator<unknown[]> {
  readonly name = '$mergeObjects';

  protected childrenOf(operand: unknown[]): unknown[] {
    return operand;
  }

  protected evaluateNormalized(
    operand: unknown[],
    context: ExpressionContext,
  ): unknown {
    const evaluated = operand.map(value => context.evaluate(value));
    const inputs = evaluated.length === 1 && Array.isArray(evaluated[0])
      ? evaluated[0]
      : evaluated;
    return inputs.reduce<Record<string, unknown>>((result, input) => {
      if (input === null || input === undefined) return result;
      if (!isRecord(input)) {
        return this.invalid(40400, '$mergeObjects requires object inputs');
      }
      Object.assign(result, input);
      return result;
    }, {});
  }

  protected normalize(operand: unknown): unknown[] {
    return Array.isArray(operand) ? operand : [operand];
  }
}

export const mergeObjectsExpressionOperator =
  new MergeObjectsExpressionOperator();
