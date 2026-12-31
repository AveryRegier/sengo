import { BaseOperator } from '../operator';
import type {
  IndexEffect,
  OperatorIndexCandidateContext,
  OperatorIndexEffectContext,
} from '../operator';
import type {
  ExpressionContext,
  ExpressionOperator,
} from '../../expressionOperator';
import { expressionError } from '../../expressionOperator';
import { compareUnknown } from '../../array/operator';
import {
  bsonValueEquals,
  bsonValueSemantics,
} from '../../../../../util/bsonValue';

export abstract class ComparisonOperator<
  TValue = unknown,
  TQueryValue = TValue,
> extends BaseOperator<TValue, TQueryValue> {
  protected abstract compareValues(
    left: TValue,
    right: TQueryValue,
  ): boolean;

  match(foundValue: TValue, queryValue: TQueryValue): boolean {
    return haveComparableTypes(foundValue, queryValue) &&
      this.compareValues(foundValue, queryValue);
  }

  compare(actualValue: TValue, queryValue: TQueryValue): boolean {
    return haveComparableTypes(actualValue, queryValue) &&
      this.compareValues(actualValue, queryValue);
  }

  expression(left: TValue, right: TQueryValue): boolean {
    return this.compareValues(left, right);
  }

  matchFieldPathValues(
    fieldValues: readonly unknown[],
    queryValue: TQueryValue,
    _fieldKey?: string,
  ): boolean {
    return fieldValues.some(value =>
      Array.isArray(value)
        ? value.some(item => this.match(item as TValue, queryValue))
        : this.match(value as TValue, queryValue),
    );
  }
}

export abstract class OrderedComparisonOperator
  extends ComparisonOperator<ComparableValue> {
  match(left: ComparableValue, right: ComparableValue): boolean {
    return haveComparableTypes(left, right) &&
      this.compareOrder(bsonValueSemantics.compare(left, right));
  }

  expression(left: ComparableValue, right: ComparableValue): boolean {
    return this.compareOrder(compareUnknown(left, right));
  }

  canContributeIndexCandidates(
    context: OperatorIndexCandidateContext,
  ): boolean {
    return !context.lookupField ||
      context.index.unique ||
      typeof context.queryValue === 'string';
  }

  indexEffect(context: OperatorIndexEffectContext): IndexEffect {
    const selectedIndex = context.selectedIndex;
    if (!selectedIndex) return { kind: 'none' };
    const finalField = selectedIndex.fields[selectedIndex.fields.length - 1];
    const lookupField =
      selectedIndex.fields.length === 1 || context.fieldKey !== finalField;
    if (!lookupField || selectedIndex.unique) {
      return super.indexEffect(context);
    }
    return typeof context.queryValue === 'string'
      ? {
          kind: 'narrowing',
          entryKeys: [...selectedIndex.entryKeys],
        }
      : { kind: 'none' };
  }

  protected abstract compareOrder(order: number): boolean;
}

export class ComparisonExpressionOperator implements ExpressionOperator {
  constructor(
    readonly name: string,
    private readonly operator: BaseOperator<unknown, unknown>,
  ) {}

  children(operand: unknown): unknown[] {
    this.validate(operand);
    return operand;
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    const [left, right] = this.children(operand).map(argument =>
      context.evaluate(argument),
    );
    return this.operator.expression(left, right);
  }

  validate(operand: unknown): asserts operand is [unknown, unknown] {
    if (!Array.isArray(operand) || operand.length !== 2) {
      throw expressionError(
        16020,
        `Expression ${this.name} takes exactly 2 arguments`,
      );
    }
  }
}

export function expressionValuesEqual(left: unknown, right: unknown): boolean {
  return bsonValueEquals(left, right);
}

export type ComparableValue =
  | number
  | bigint
  | string
  | boolean
  | Date;

function haveComparableTypes(left: unknown, right: unknown): boolean {
  return left !== null &&
    right !== null &&
    !Array.isArray(left) &&
    !Array.isArray(right) &&
    bsonValueSemantics.areComparable(left, right);
}
