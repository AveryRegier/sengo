import type { ExpressionContext } from '../expressionOperator';
import { ConditionalExpressionOperator } from './operator';
import { isRecord } from '../array/operator';

type LetOperand = {
  vars: Record<string, unknown>;
  in: unknown;
};

class LetExpressionOperator extends ConditionalExpressionOperator<LetOperand> {
  readonly name = '$let';

  protected childrenOf(operand: LetOperand): unknown[] {
    return [...Object.values(operand.vars), operand.in];
  }

  protected evaluateNormalized(
    operand: LetOperand,
    context: ExpressionContext,
  ): unknown {
    const variables = Object.fromEntries(
      Object.entries(operand.vars).map(([name, expression]) => [
        name,
        context.evaluate(expression),
      ]),
    );
    return context.evaluate(operand.in, {
      ...context.variables,
      ...variables,
    });
  }

  protected normalize(operand: unknown): LetOperand {
    if (!isRecord(operand)) {
      return this.invalid(16874, 'Expression $let requires an object');
    }
    if (!isRecord(operand.vars)) {
      return this.invalid(16875, '$let requires vars to be an object');
    }
    if (Object.prototype.hasOwnProperty.call(operand.vars, 'ROOT')) {
      return this.invalid(
        9,
        "'ROOT' starts with an invalid character for a user variable name",
      );
    }
    if (!Object.prototype.hasOwnProperty.call(operand, 'in')) {
      return this.invalid(16877, "Missing 'in' parameter to $let");
    }
    const unknown = Object.keys(operand).find(
      key => !['vars', 'in'].includes(key),
    );
    if (unknown !== undefined) {
      return this.invalid(16874, `Unrecognized parameter: ${unknown}`);
    }
    return operand as LetOperand;
  }
}

export const letExpressionOperator = new LetExpressionOperator();
