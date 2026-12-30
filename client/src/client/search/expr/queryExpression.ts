import { isDeepStrictEqual } from 'node:util';
import { resolveFieldPath } from '../../../util/fieldPath';
import type { BaseOperator } from './operator';
import type {
  ExpressionContext,
  ExpressionOperator,
} from './expressionOperator';
import { expressionError } from './expressionOperator';
import { addExpressionOperator } from './arithmetic/add';
import { subtractExpressionOperator } from './arithmetic/subtract';
import { divideExpressionOperator } from './arithmetic/divide';
import { modExpressionOperator } from './arithmetic/mod';
import { absExpressionOperator } from './arithmetic/abs';
import { sumExpressionOperator } from './arithmetic/sum';
import { multiplyExpressionOperator } from './arithmetic/multiply';

class ComparisonExpressionOperator implements ExpressionOperator {
  constructor(
    readonly name: string,
    private readonly operator: BaseOperator,
  ) {}

  children(operand: unknown): unknown[] {
    this.validate(operand);
    return operand;
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    const [left, right] = this.children(operand)
      .map(argument => context.evaluator.evaluate(context.document, argument));
    return this.operator.expression(left, right);
  }

  validate(operand: unknown): asserts operand is [unknown, unknown] {
    if (!Array.isArray(operand) || operand.length !== 2) {
      throw expressionError(16020, `Expression ${this.name} takes exactly 2 arguments`);
    }
  }
}

class ConditionalExpressionOperator implements ExpressionOperator {
  readonly name = '$cond';

  children(operand: unknown): unknown[] {
    this.validate(operand);
    return [operand.if, operand.then, operand.else];
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    this.validate(operand);
    const branch = context.evaluator.evaluate(context.document, operand.if)
      ? operand.then
      : operand.else;
    return context.evaluator.evaluate(context.document, branch);
  }

  validate(operand: unknown): asserts operand is {
    if: unknown;
    then: unknown;
    else: unknown;
  } {
    if (operand === null || typeof operand !== 'object' || Array.isArray(operand) ||
      !Object.prototype.hasOwnProperty.call(operand, 'if') ||
      !Object.prototype.hasOwnProperty.call(operand, 'then') ||
      !Object.prototype.hasOwnProperty.call(operand, 'else')) {
      throw expressionError(17080, 'Expression $cond requires if, then, and else');
    }
  }
}

export class QueryExpressionEvaluator {
  private static readonly comparisonNames = new Set(['$eq', '$gt', '$gte']);

  private readonly specialOperators: Record<string, ExpressionOperator> = {
    $cond: new ConditionalExpressionOperator(),
    $multiply: multiplyExpressionOperator,
    $add: addExpressionOperator,
    $subtract: subtractExpressionOperator,
    $divide: divideExpressionOperator,
    $mod: modExpressionOperator,
    $abs: absExpressionOperator,
    $sum: sumExpressionOperator,
  };

  private readonly comparisonOperators = new Map<string, ComparisonExpressionOperator>();

  constructor(private readonly resolveOperator: (name: string) => BaseOperator | undefined) {}

  evaluate(document: Record<string, unknown>, expression: unknown): unknown {
    if (Array.isArray(expression)) {
      return expression.map(value => this.evaluate(document, value));
    }

    if (typeof expression === 'string' && expression.startsWith('$')) {
      const resolution = resolveFieldPath(document, expression.slice(1));
      return resolution.exists ? resolution.values[0]?.value : undefined;
    }

    if (
      expression === null ||
      typeof expression !== 'object' ||
      expression instanceof Date
    ) {
      return expression;
    }

    const entries = Object.entries(expression);
    const expressionEntries = entries.filter(([name]) => name.startsWith('$'));
    if (expressionEntries.length === 0) {
      return Object.fromEntries(
        entries.map(([name, value]) => [name, this.evaluate(document, value)]),
      );
    }

    const [name, operand] = expressionEntries[0];
    const operator = this.getOperator(name);
    return operator.evaluate(operand, { document, evaluator: this });
  }

  validate(expression: unknown): void {
    if (Array.isArray(expression)) {
      expression.forEach(value => this.validate(value));
      return;
    }

    if (expression === null || typeof expression !== 'object') return;

    const entries = Object.entries(expression);
    const expressionEntries = entries.filter(([name]) => name.startsWith('$'));
    if (expressionEntries.length === 0) return;

    for (const [name, operand] of expressionEntries) {
      const operator = this.getOperator(name);
      operator.validate(operand);
      operator.children(operand).forEach(child => this.validate(child));
    }
  }

  matches(document: Record<string, unknown>, expression: unknown): boolean {
    return Boolean(this.evaluate(document, expression));
  }

  private getOperator(name: string): ExpressionOperator {
    const special = this.specialOperators[name];
    if (special) return special;

    const existing = this.comparisonOperators.get(name);
    if (existing) return existing;

    const comparison = QueryExpressionEvaluator.comparisonNames.has(name)
      ? this.resolveOperator(name)
      : undefined;
    if (!comparison) {
      throw expressionError(168, `Unrecognized expression '${name}'`);
    }

    const expressionOperator = new ComparisonExpressionOperator(name, comparison);
    this.comparisonOperators.set(name, expressionOperator);
    return expressionOperator;
  }
}

export function expressionValuesEqual(left: unknown, right: unknown): boolean {
  return isDeepStrictEqual(left, right);
}
