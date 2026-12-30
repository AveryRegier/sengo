import type { ExpressionContext } from '../expressionOperator';
import {
  ArrayExpressionOperator,
  evaluateExpression,
  evaluated,
  isRecord,
  requireArray,
} from './operator';

type ZipOperand = {
  inputs: unknown;
  useLongestLength?: unknown;
  defaults?: unknown;
};

class ZipExpressionOperator extends ArrayExpressionOperator<ZipOperand> {
  readonly name = '$zip';

  protected childrenOf(operand: ZipOperand): unknown[] {
    return [
      operand.inputs,
      ...('useLongestLength' in operand ? [operand.useLongestLength] : []),
      ...('defaults' in operand ? [operand.defaults] : []),
    ];
  }

  protected evaluateNormalized(
    operand: ZipOperand,
    context: ExpressionContext,
  ): unknown {
    const inputExpressions = operand.inputs as unknown[];
    if (inputExpressions.length === 0) {
      return this.invalid(34465, '$zip requires at least one input array');
    }
    const useLongestLength = operand.useLongestLength === undefined
      ? false
      : Boolean(evaluateExpression(context, operand.useLongestLength));
    if ('defaults' in operand && !useLongestLength) {
      return this.invalid(
        34466,
        '$zip cannot specify defaults unless useLongestLength is true',
      );
    }
    const inputs = evaluated(context, inputExpressions);
    if (inputs.some(input => input === null || input === undefined)) return null;
    for (const input of inputs) {
      requireArray(input, 34468, '$zip found a non-array expression in inputs');
    }

    let defaults: unknown[] | undefined;
    if ('defaults' in operand) {
      const defaultsValue = evaluateExpression(context, operand.defaults);
      requireArray(
        defaultsValue,
        34467,
        '$zip defaults and inputs must have the same length',
      );
      if (defaultsValue.length !== inputs.length) {
        return this.invalid(
          34467,
          '$zip defaults and inputs must have the same length',
        );
      }
      defaults = defaultsValue;
    }

    const arrays = inputs as unknown[][];
    const length = useLongestLength
      ? Math.max(...arrays.map(value => value.length))
      : Math.min(...arrays.map(value => value.length));
    return Array.from({ length }, (_, index) =>
      arrays.map((input, inputIndex) =>
        index < input.length ? input[index] : defaults?.[inputIndex] ?? null,
      ),
    );
  }

  protected normalize(operand: unknown): ZipOperand {
    if (!isRecord(operand) || !Array.isArray(operand.inputs)) {
      return this.invalid(34465, '$zip requires an inputs array');
    }
    if (operand.inputs.length === 0) {
      return this.invalid(34465, '$zip requires at least one input array');
    }
    const unknown = Object.keys(operand).find(
      key => !['inputs', 'useLongestLength', 'defaults'].includes(key),
    );
    if (unknown !== undefined) {
      return this.invalid(34464, `Unrecognized parameter: ${unknown}`);
    }
    return operand as ZipOperand;
  }
}

export const zipExpressionOperator = new ZipExpressionOperator();
