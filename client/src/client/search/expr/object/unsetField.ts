import type { ExpressionContext } from '../expressionOperator';
import { ArrayExpressionOperator, isRecord } from '../array/operator';

type UnsetFieldOperand = {
  field: unknown;
  input: unknown;
};

class UnsetFieldExpressionOperator
  extends ArrayExpressionOperator<UnsetFieldOperand> {
  readonly name = '$unsetField';

  protected childrenOf(operand: UnsetFieldOperand): unknown[] {
    return [operand.field, operand.input];
  }

  protected evaluateNormalized(
    operand: UnsetFieldOperand,
    context: ExpressionContext,
  ): unknown {
    const input = context.evaluate(operand.input);
    if (input === null || input === undefined) return null;
    if (!isRecord(input)) {
      return this.invalid(
        4161105,
        "$unsetField requires 'input' to evaluate to type Object",
      );
    }

    if (typeof operand.field === 'string' && operand.field.startsWith('$')) {
      return this.invalid(
        4161108,
        "$unsetField does not support a field path reference for 'field'",
      );
    }
    if (
      isRecord(operand.field) &&
      Object.keys(operand.field).some(name => name.startsWith('$')) &&
      !(
        Object.keys(operand.field).length === 1 &&
        Object.prototype.hasOwnProperty.call(operand.field, '$literal')
      )
    ) {
      return this.invalid(
        4161106,
        "$unsetField requires 'field' to evaluate to a constant",
      );
    }

    const field = context.evaluate(operand.field);
    if (typeof field !== 'string') {
      return this.invalid(
        4161107,
        "$unsetField requires 'field' to evaluate to type String",
      );
    }

    const result = { ...input };
    delete result[field];
    return result;
  }

  protected normalize(operand: unknown): UnsetFieldOperand {
    if (!isRecord(operand)) {
      return this.invalid(4161100, '$unsetField only supports an object argument');
    }
    if (!Object.prototype.hasOwnProperty.call(operand, 'field')) {
      return this.invalid(
        4161102,
        "$unsetField requires 'field' to be specified",
      );
    }
    if (!Object.prototype.hasOwnProperty.call(operand, 'input')) {
      return this.invalid(
        4161109,
        "$unsetField requires 'input' to be specified",
      );
    }
    const unknown = Object.keys(operand).find(
      field => !['field', 'input'].includes(field),
    );
    if (unknown !== undefined) {
      return this.invalid(
        4161101,
        `$unsetField found an unknown argument: ${unknown}`,
      );
    }
    return operand as UnsetFieldOperand;
  }
}

export const unsetFieldExpressionOperator = new UnsetFieldExpressionOperator();
