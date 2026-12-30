import type { ExpressionContext } from '../expressionOperator';
import {
  ArrayExpressionOperator,
  evaluateExpression,
  isRecord,
  requireArray,
  withVariable,
} from './operator';

type ReduceOperand = { input: unknown; initialValue: unknown; in: unknown };

class ReduceExpressionOperator
  extends ArrayExpressionOperator<ReduceOperand> {
  readonly name = '$reduce';

  protected childrenOf(operand: ReduceOperand): unknown[] {
    return [operand.input, operand.initialValue, operand.in];
  }

  protected evaluateNormalized(
    operand: ReduceOperand,
    context: ExpressionContext,
  ): unknown {
    const input = evaluateExpression(context, operand.input);
    if (input === null || input === undefined) return null;
    requireArray(input, 40080, "$reduce requires that 'input' be an array");
    let value = evaluateExpression(context, operand.initialValue);
    if (input.length > 0 && operand.in === '$$value') return undefined;
    for (const item of input) {
      const variables = withVariable(
        { ...context, variables: withVariable(context, 'value', value) },
        'this',
        item,
      );
      value = evaluateExpression(context, operand.in, variables);
    }
    return value;
  }

  protected normalize(operand: unknown): ReduceOperand {
    if (!isRecord(operand)) {
      return this.invalid(40076, '$reduce requires an object argument');
    }
    const unknown = Object.keys(operand).find(
      key => !['input', 'initialValue', 'in'].includes(key),
    );
    if (unknown !== undefined) {
      return this.invalid(40076, `found an unknown argument: ${unknown}`);
    }
    if (!Object.prototype.hasOwnProperty.call(operand, 'input')) {
      return this.invalid(40077, "$reduce requires 'input' to be specified");
    }
    if (!Object.prototype.hasOwnProperty.call(operand, 'initialValue')) {
      return this.invalid(
        40078,
        "$reduce requires 'initialValue' to be specified",
      );
    }
    if (!Object.prototype.hasOwnProperty.call(operand, 'in')) {
      return this.invalid(40079, "$reduce requires 'in' to be specified");
    }
    return operand as ReduceOperand;
  }
}

export const reduceExpressionOperator = new ReduceExpressionOperator();
