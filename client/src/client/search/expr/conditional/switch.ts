import type { ExpressionContext } from '../expressionOperator';
import { ConditionalExpressionOperator } from './operator';

type SwitchBranch = {
  case: unknown;
  then: unknown;
};

type SwitchOperand = {
  branches: SwitchBranch[];
  default?: unknown;
};

export class SwitchExpressionOperator extends ConditionalExpressionOperator<
  SwitchOperand
> {
  readonly name = '$switch';

  protected childrenOf(operand: SwitchOperand): unknown[] {
    return operand.branches.flatMap(branch => [branch.case, branch.then])
      .concat(
        Object.prototype.hasOwnProperty.call(operand, 'default')
          ? [operand.default]
          : [],
      );
  }

  protected evaluateNormalized(
    operand: SwitchOperand,
    context: ExpressionContext,
  ): unknown {
    for (const branch of operand.branches) {
      if (context.evaluator.evaluate(
        context.document,
        branch.case,
        context.variables,
        true,
      )) {
        return context.evaluator.evaluate(
          context.document,
          branch.then,
          context.variables,
          true,
        );
      }
    }
    if (Object.prototype.hasOwnProperty.call(operand, 'default')) {
      return context.evaluator.evaluate(
        context.document,
        operand.default,
        context.variables,
        true,
      );
    }
    return this.invalid(
      40069,
      'Expression $switch encountered an undefined branch',
    );
  }

  protected normalize(operand: unknown): SwitchOperand {
    if (
      operand === null ||
      typeof operand !== 'object' ||
      Array.isArray(operand)
    ) {
      return this.invalid(
        40068,
        'Expression $switch requires a non-empty branches array',
      );
    }

    const branches = (operand as Record<string, unknown>).branches;
    if (!Array.isArray(branches) || branches.length === 0) {
      return this.invalid(
        40068,
        'Expression $switch requires a non-empty branches array',
      );
    }
    for (const branch of branches as unknown[]) {
      if (
        branch === null ||
        typeof branch !== 'object' ||
        Array.isArray(branch)
      ) {
        return this.invalid(40063, 'Expression $switch branch is invalid');
      }
      const keys = Object.keys(branch);
      if (!Object.prototype.hasOwnProperty.call(branch, 'case')) {
        return this.invalid(40064, 'Expression $switch branch requires case');
      }
      if (!Object.prototype.hasOwnProperty.call(branch, 'then')) {
        return this.invalid(40065, 'Expression $switch branch requires then');
      }
      if (keys.length !== 2) {
        return this.invalid(40063, 'Expression $switch branch has extra fields');
      }
    }

    return operand as SwitchOperand;
  }
}

export const switchExpressionOperator = new SwitchExpressionOperator();
