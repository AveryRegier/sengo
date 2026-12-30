import type { ExpressionContext } from '../expressionOperator';
import {
  ConditionalExpressionOperator,
  hasConditionalBranches,
  type ConditionalOperand,
} from './operator';

export class CondExpressionOperator extends ConditionalExpressionOperator<
  ConditionalOperand
> {
  readonly name = '$cond';

  protected childrenOf(operand: ConditionalOperand): unknown[] {
    return [operand.if, operand.then, operand.else];
  }

  protected evaluateNormalized(
    operand: ConditionalOperand,
    context: ExpressionContext,
  ): unknown {
    const condition = context.evaluator.evaluate(
      context.document,
      operand.if,
    );
    const branch = condition ? operand.then : operand.else;
    return context.evaluator.evaluate(
      context.document,
      branch,
      context.variables,
      true,
    );
  }

  protected normalize(operand: unknown): ConditionalOperand {
    if (Array.isArray(operand)) {
      if (operand.length !== 3) {
        return this.invalid(
          16020,
          'Expression $cond takes exactly 3 arguments',
        );
      }
      const [condition, thenBranch, elseBranch] = operand;
      return {
        if: condition,
        then: thenBranch,
        else: elseBranch,
      };
    }
    if (operand === null || typeof operand !== 'object') {
      return this.invalid(
        16020,
        'Expression $cond requires an object or an array',
      );
    }
    if (!hasConditionalBranches(operand)) {
      return this.invalid(
        17082,
        'Expression $cond requires if, then, and else',
      );
    }
    return operand;
  }
}

export const condExpressionOperator = new CondExpressionOperator();
