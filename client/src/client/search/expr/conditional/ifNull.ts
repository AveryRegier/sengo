import type { ExpressionContext } from '../expressionOperator';
import { isRemoveVariable } from '../queryExpression';
import { ConditionalExpressionOperator } from './operator';

export class IfNullExpressionOperator extends ConditionalExpressionOperator<
  unknown[]
> {
  readonly name = '$ifNull';

  protected childrenOf(operand: unknown[]): unknown[] {
    return operand;
  }

  protected evaluateNormalized(
    operands: unknown[],
    context: ExpressionContext,
  ): unknown {
    for (const operand of operands) {
      const value = context.evaluate(operand);
      if (
        value !== null &&
        value !== undefined &&
        !isRemoveVariable(value)
      ) {
        return value;
      }
    }
    return null;
  }

  protected normalize(operand: unknown): unknown[] {
    if (!Array.isArray(operand) || operand.length < 2) {
      return this.invalid(
        1257300,
        'Expression $ifNull requires at least 2 arguments',
      );
    }
    return operand;
  }
}

export const ifNullExpressionOperator = new IfNullExpressionOperator();
