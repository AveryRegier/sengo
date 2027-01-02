import type { ExpressionContext } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { isRecord } from '../array/operator';
import { StringExpressionOperator } from './operator';

type ConvertOperand = {
  input: unknown;
  to: unknown;
  onError?: unknown;
  onNull?: unknown;
};

class ConvertExpressionOperator
  extends StringExpressionOperator<ConvertOperand> {
  readonly name = '$convert';

  protected childrenOf(operand: ConvertOperand): unknown[] {
    return [
      operand.input,
      operand.to,
      ...('onError' in operand ? [operand.onError] : []),
      ...('onNull' in operand ? [operand.onNull] : []),
    ];
  }

  protected evaluateNormalized(
    operand: ConvertOperand,
    context: ExpressionContext,
  ): unknown {
    const input = context.evaluate(operand.input);
    if (input === null || input === undefined) {
      return 'onNull' in operand ? context.evaluate(operand.onNull) : null;
    }

    try {
      const target = context.evaluate(operand.to);
      return convert(input, target);
    } catch (error) {
      if ('onError' in operand) return context.evaluate(operand.onError);
      throw error;
    }
  }

  protected normalize(operand: unknown): ConvertOperand {
    if (!isRecordOperand(operand)) {
      return this.invalid(9, '$convert requires an object as argument');
    }
    if (!Object.prototype.hasOwnProperty.call(operand, 'to')) {
      return this.invalid(9, "Missing 'to' parameter to $convert");
    }
    if (!Object.prototype.hasOwnProperty.call(operand, 'input')) {
      return this.invalid(9, "Missing 'input' parameter to $convert");
    }
    return operand as ConvertOperand;
  }
}

function isRecordOperand(
  operand: unknown,
): operand is Record<string, unknown> {
  return isRecord(operand);
}

function convert(input: unknown, target: unknown): unknown {
  if (target === 'int' || target === 16) {
    if (typeof input === 'number') return Math.trunc(input);
    if (typeof input === 'boolean') return input ? 1 : 0;
    if (typeof input === 'string' && /^[+-]?\d+$/.test(input.trim())) {
      const value = Number(input);
      if (Number.isFinite(value)) return Math.trunc(value);
    }
    throw expressionError(241, 'Failed to parse number');
  }
  if (target === 'long' || target === 18) {
    if (typeof input === 'boolean') return input ? 1 : 0;
    if (typeof input === 'number') return Math.trunc(input);
    if (typeof input === 'string' && /^[+-]?\d+$/.test(input.trim())) {
      const value = Number(input);
      if (Number.isFinite(value)) return Math.trunc(value);
    }
    throw expressionError(241, 'Failed to parse number');
  }
  if (target === 'double' || target === 1) {
    if (typeof input === 'string') {
      const text = input.trim();
      if (text === '' || text.startsWith('0x') || text.startsWith('0X')) {
        throw expressionError(241, 'Failed to parse number');
      }
    }
    const value = typeof input === 'number' ? input : Number(input);
    if (Number.isFinite(value)) return value;
    throw expressionError(241, 'Failed to parse number');
  }
  if (target === 'string' || target === 2) return String(input);
  throw expressionError(241, `Unsupported conversion target ${String(target)}`);
}

export const convertExpressionOperator = new ConvertExpressionOperator();
