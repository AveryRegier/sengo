import type { ExpressionContext } from '../expressionOperator';
import {
  ArrayExpressionOperator,
  evaluateExpression,
  isRecord,
  requireArray,
  requireInt32,
  withVariable,
} from './operator';

type FilterOperand = {
  input: unknown;
  as?: unknown;
  cond: unknown;
  limit?: unknown;
};

class FilterExpressionOperator
  extends ArrayExpressionOperator<FilterOperand> {
  readonly name = '$filter';

  protected childrenOf(operand: FilterOperand): unknown[] {
    return [
      operand.input,
      operand.cond,
      ...('limit' in operand ? [operand.limit] : []),
    ];
  }

  protected evaluateNormalized(
    operand: FilterOperand,
    context: ExpressionContext,
  ): unknown {
    const input = evaluateExpression(context, operand.input);
    if (input === null || input === undefined) return null;
    requireArray(input, 28651, 'input to $filter must be an array');

    let limit = Number.POSITIVE_INFINITY;
    if (Object.prototype.hasOwnProperty.call(operand, 'limit')) {
      const limitValue = evaluateExpression(context, operand.limit);
      if (limitValue !== null && limitValue !== undefined) {
        limit = requireInt32(
          limitValue,
          327391,
          'limit must be represented as a 32-bit integral value',
        );
        if (limit <= 0) {
          return this.invalid(327392, 'limit must be greater than 0');
        }
      }
    }

    const variable = operand.as === undefined ? 'this' : String(operand.as);
    const result: unknown[] = [];
    for (const value of input) {
      const matches = evaluateExpression(
        context,
        operand.cond,
        withVariable(context, variable, value),
      );
      if (matches) result.push(value);
      if (result.length === limit) break;
    }
    return result;
  }

  protected normalize(operand: unknown): FilterOperand {
    if (!isRecord(operand)) {
      return this.invalid(28648, '$filter requires an object argument');
    }
    if (!Object.prototype.hasOwnProperty.call(operand, 'input')) {
      return this.invalid(28648, "Missing 'input' parameter");
    }
    if (!Object.prototype.hasOwnProperty.call(operand, 'cond')) {
      return this.invalid(28650, "Missing 'cond' parameter");
    }
    const unknown = Object.keys(operand).find(
      key => !['input', 'as', 'cond', 'limit'].includes(key),
    );
    if (unknown !== undefined) {
      return this.invalid(28646, `Unrecognized parameter: ${unknown}`);
    }
    return operand as FilterOperand;
  }
}

export const filterExpressionOperator = new FilterExpressionOperator();
