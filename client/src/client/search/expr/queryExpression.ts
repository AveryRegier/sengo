import { resolveFieldPath } from '../../../util/fieldPath';
import type { BaseOperator } from './predicate/operator';
import type {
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
import { ComparisonExpressionOperator } from './predicate/comparison/operator';
import { condExpressionOperator } from './conditional/cond';
import { ifNullExpressionOperator } from './conditional/ifNull';
import { switchExpressionOperator } from './conditional/switch';
import { concatExpressionOperator } from './string/concat';
import { indexOfCpExpressionOperator } from './string/indexOfCP';
import { ltrimExpressionOperator } from './string/ltrim';
import { replaceAllExpressionOperator } from './string/replaceAll';
import { rtrimExpressionOperator } from './string/rtrim';
import { strLenCpExpressionOperator } from './string/strLenCP';
import { substrCpExpressionOperator } from './string/substrCP';
import { toLowerExpressionOperator } from './string/toLower';
import { toStringExpressionOperator } from './string/toString';
import { toUpperExpressionOperator } from './string/toUpper';
import { trimExpressionOperator } from './string/trim';

export class QueryExpressionEvaluator {
  private static readonly comparisonNames = new Set(['$eq', '$gt', '$gte']);

  private readonly specialOperators: Record<string, ExpressionOperator> = {
    $cond: condExpressionOperator,
    $ifNull: ifNullExpressionOperator,
    $switch: switchExpressionOperator,
    $multiply: multiplyExpressionOperator,
    $add: addExpressionOperator,
    $subtract: subtractExpressionOperator,
    $divide: divideExpressionOperator,
    $mod: modExpressionOperator,
    $abs: absExpressionOperator,
    $sum: sumExpressionOperator,
    $concat: concatExpressionOperator,
    $indexOfCP: indexOfCpExpressionOperator,
    $ltrim: ltrimExpressionOperator,
    $replaceAll: replaceAllExpressionOperator,
    $rtrim: rtrimExpressionOperator,
    $strLenCP: strLenCpExpressionOperator,
    $substrCP: substrCpExpressionOperator,
    $toLower: toLowerExpressionOperator,
    $toString: toStringExpressionOperator,
    $toUpper: toUpperExpressionOperator,
    $trim: trimExpressionOperator,
  };

  private readonly comparisonOperators = new Map<string, ComparisonExpressionOperator>();

  constructor(
    private readonly resolveOperator:
      (name: string) => BaseOperator<unknown, unknown> | undefined,
  ) {}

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
      expression instanceof Date ||
      (
        typeof (expression as { _bsontype?: unknown })._bsontype === 'string'
      )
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
