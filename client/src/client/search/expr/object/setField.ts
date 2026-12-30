import type { ExpressionContext } from '../expressionOperator';
import { isRecord, ArrayExpressionOperator } from '../array/operator';
import { isRemoveVariable } from '../queryExpression';

type SetFieldOperand = {
  field: unknown;
  input: unknown;
  value: unknown;
};

class SetFieldExpressionOperator
  extends ArrayExpressionOperator<SetFieldOperand> {
  readonly name = '$setField';

  protected childrenOf(operand: SetFieldOperand): unknown[] {
    return [operand.field, operand.input, operand.value];
  }

  protected evaluateNormalized(
    operand: SetFieldOperand,
    context: ExpressionContext,
  ): unknown {
    const input = context.evaluate(operand.input);
    if (input === null || input === undefined) return null;
    if (!isRecord(input)) {
      return this.invalid(
        4161105,
        "$setField requires 'input' to evaluate to type Object",
      );
    }
    const field = context.evaluate(operand.field);
    if (typeof field !== 'string') {
      return this.invalid(
        4161107,
        "$setField requires 'field' to evaluate to type String",
      );
    }
    const value = context.evaluate(operand.value);
    const result = { ...input };
    if (isRemoveVariable(value)) {
      delete result[field];
    } else {
      result[field] = value;
    }
    return result;
  }

  protected normalize(operand: unknown): SetFieldOperand {
    if (!isRecord(operand)) {
      return this.invalid(4161100, '$setField requires an object argument');
    }
    for (const field of ['field', 'input', 'value'] as const) {
      if (!Object.prototype.hasOwnProperty.call(operand, field)) {
        return this.invalid(
          4161100,
          `$setField requires '${field}' to be specified`,
        );
      }
    }
    const unknown = Object.keys(operand).find(
      field => !['field', 'input', 'value'].includes(field),
    );
    if (unknown !== undefined) {
      return this.invalid(
        4161100,
        `$setField found an unknown argument: ${unknown}`,
      );
    }
    return operand as SetFieldOperand;
  }
}

export const setFieldExpressionOperator = new SetFieldExpressionOperator();
