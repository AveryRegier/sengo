import { resolveFieldPath } from '../../../../util/fieldPath';
import type {
  ExpressionContext,
  ExpressionOperator,
} from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { bsonTypeName } from '../string/operator';

export abstract class ArrayExpressionOperator<TOperand>
  implements ExpressionOperator {
  abstract readonly name: string;

  children(operand: unknown): unknown[] {
    return this.childrenOf(this.normalize(operand));
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    return this.evaluateNormalized(this.normalize(operand), context);
  }

  validate(operand: unknown): void {
    this.normalize(operand);
  }

  protected abstract childrenOf(operand: TOperand): unknown[];

  protected abstract evaluateNormalized(
    operand: TOperand,
    context: ExpressionContext,
  ): unknown;

  protected abstract normalize(operand: unknown): TOperand;

  protected invalid(code: number, message: string): never {
    throw expressionError(code, message);
  }
}

export function evaluated(
  context: ExpressionContext,
  expressions: readonly unknown[],
): unknown[] {
  return expressions.map(expression =>
    context.evaluator.evaluate(
      context.document,
      expression,
      context.variables,
      true,
    ),
  );
}

export function evaluateExpression(
  context: ExpressionContext,
  expression: unknown,
  variables = context.variables,
): unknown {
  return context.evaluator.evaluate(context.document, expression, variables, true);
}

export function withVariable(
  context: ExpressionContext,
  name: string,
  value: unknown,
): Readonly<Record<string, unknown>> {
  return { ...context.variables, [name]: value };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function requireArray(
  value: unknown,
  code: number,
  message: string,
): asserts value is unknown[] {
  if (!Array.isArray(value)) {
    throw expressionError(code, message);
  }
}

export function requireObjectOperand(
  value: unknown,
  name: string,
  code: number,
): asserts value is Record<string, unknown> {
  if (!isRecord(value)) {
    throw expressionError(code, `${name} requires an object as an argument`);
  }
}

export function requireInt32(
  value: unknown,
  code: number,
  message: string,
): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < -0x80000000 ||
    value > 0x7fffffff
  ) {
    throw expressionError(code, message);
  }
  return value;
}

export function requireUnaryOperand(
  operand: unknown,
  name: string,
): [unknown] {
  if (Array.isArray(operand)) {
    if (operand.length !== 1) {
      throw expressionError(
        16020,
        `Expression ${name} takes exactly 1 arguments`,
      );
    }
    return operand as [unknown];
  }
  return [operand];
}

export function compareUnknown(left: unknown, right: unknown): number {
  if (left === right) return 0;
  if (left === undefined || left === null) return -1;
  if (right === undefined || right === null) return 1;
  if (left instanceof Date && right instanceof Date) {
    return left.getTime() - right.getTime();
  }
  if (typeof left === 'number' && typeof right === 'number') {
    return left - right;
  }
  if (typeof left === 'string' && typeof right === 'string') {
    return left < right ? -1 : 1;
  }
  if (typeof left === 'boolean' && typeof right === 'boolean') {
    return left === right ? 0 : left ? 1 : -1;
  }
  const leftText = `${bsonTypeName(left)}:${JSON.stringify(left)}`;
  const rightText = `${bsonTypeName(right)}:${JSON.stringify(right)}`;
  return leftText < rightText ? -1 : 1;
}

export function fieldValue(document: unknown, path: string): unknown {
  const resolution = resolveFieldPath(document, path);
  return resolution.exists ? resolution.values[0]?.value : undefined;
}
