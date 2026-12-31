import { notImplementedMongo } from '../../../../utils';
import { MongoServerError } from '../../../../errors';
import { bsonValueEquals } from '../../../../util/bsonValue';

export type OperatorResolver =
  (name: string) => BaseOperator<unknown, unknown> | undefined;

export type FieldPathMatchContext = {
  values: readonly unknown[];
  exists: boolean;
  traversedArray: boolean;
};

export type OperatorIndexPredicate = {
  predicate?: Record<string, unknown>;
  residual: boolean;
};

export type IndexEffect =
  | { kind: 'exact'; entryKeys: string[] }
  | { kind: 'narrowing'; entryKeys: string[] }
  | { kind: 'none' };

export type SelectedIndexEffectContext = {
  indexName: string;
  fields: string[];
  unique: boolean;
  entryKeys: string[];
  finalFieldFiltered: boolean;
  documentCoverageComplete: boolean;
  statsComplete: boolean;
  multikeyPossible: boolean;
};

export type OperatorIndexEffectContext = {
  fieldKey: string;
  expression: Record<string, unknown>;
  queryValue: unknown;
  appliedAtIndex: boolean;
  indexPrefilterNote?: string;
  selectedIndex?: SelectedIndexEffectContext;
};

export type OperatorIdLookup =
  | { kind: 'values'; values: readonly unknown[] }
  | { kind: 'regex'; operand: unknown };

export type EqualityIndexPlan = {
  values: unknown[];
  coversExpression: boolean;
};

export abstract class BaseOperator<TValue = unknown, TQueryValue = unknown> {
  abstract readonly name: string;
  readonly canApplyAt: 'index' | 'postLoad' = 'index';

  abstract match(
    foundValue: TValue,
    queryValue: TQueryValue,
    fieldKey?: string,
  ): boolean;

  compare(actualValue: TValue, queryValue: TQueryValue): boolean {
    return this.match(actualValue, queryValue);
  }

  expression(
    left: TValue,
    right: TQueryValue,
    fieldKey?: string,
  ): boolean {
    return this.compare(left, right);
  }

  requiresPostLoad(_queryValue: TQueryValue): boolean {
    return this.canApplyAt === 'postLoad';
  }

  indexPredicate(
    _expression: Record<string, unknown>,
    queryValue: TQueryValue,
    _fieldKey?: string,
  ): OperatorIndexPredicate {
    const residual = this.requiresPostLoad(queryValue);
    return {
      ...(residual ? {} : { predicate: { [this.name]: queryValue } }),
      residual,
    };
  }

  equalityIndexPlan(_queryValue: TQueryValue): EqualityIndexPlan | undefined {
    return undefined;
  }

  literalEqualityValue(_queryValue: TQueryValue): { value: unknown } | undefined {
    return undefined;
  }

  idLookup(
    _queryValue: TQueryValue,
    _expression?: Record<string, unknown>,
  ): OperatorIdLookup | undefined {
    return undefined;
  }

  appliedAtIndex(
    indexValue: unknown,
    queryValue: TQueryValue,
  ): boolean {
    return indexValue !== null &&
      typeof indexValue === 'object' &&
      !Array.isArray(indexValue) &&
      Object.prototype.hasOwnProperty.call(indexValue, this.name) &&
      bsonValueEquals(
        (indexValue as Record<string, unknown>)[this.name],
        queryValue,
      );
  }

  indexEffect(context: OperatorIndexEffectContext): IndexEffect {
    if (!context.selectedIndex) return { kind: 'none' };
    if (!context.selectedIndex.fields.includes(context.fieldKey)) {
      return { kind: 'none' };
    }
    if (this.name === '$exists') return { kind: 'none' };

    const contributes = context.appliedAtIndex ||
      context.indexPrefilterNote !== undefined;
    if (!contributes) return { kind: 'none' };
    if (context.indexPrefilterNote !== undefined) {
      return {
        kind: 'narrowing',
        entryKeys: [...context.selectedIndex.entryKeys],
      };
    }
    const lastField = context.selectedIndex.fields[
      context.selectedIndex.fields.length - 1
    ];
    if (
      this.name === '$eq' &&
      context.fieldKey === lastField &&
      Array.isArray(context.queryValue) &&
      context.selectedIndex.multikeyPossible
    ) {
      return { kind: 'none' };
    }

    const nonUniqueLookupRegex =
      this.name === '$regex' &&
      !context.selectedIndex.unique &&
      (context.selectedIndex.fields.length === 1 ||
        context.fieldKey !== lastField);
    const stringifiedNonUniqueLookup =
      !context.selectedIndex.unique &&
      (context.selectedIndex.fields.length === 1 ||
        context.fieldKey !== lastField) &&
      (this.name === '$eq' || this.name === '$in') &&
      hasStringifiedLookupCollisionRisk(context.queryValue);
    const kind = this.requiresPostLoad(context.queryValue as TQueryValue) ||
      nonUniqueLookupRegex ||
      stringifiedNonUniqueLookup
      ? 'narrowing'
      : 'exact';

    return {
      kind,
      entryKeys: [...context.selectedIndex.entryKeys],
    };
  }

  indexPrefilterNote(
    _indexValue: unknown,
    _expression: Record<string, unknown>,
  ): string | undefined {
    return undefined;
  }

  matchFieldPath(
    context: FieldPathMatchContext,
    queryValue: TQueryValue,
    fieldKey?: string,
  ): boolean {
    const candidates = context.values.length > 0 ? context.values : [undefined];
    return this.matchFieldPathValues(candidates, queryValue, fieldKey);
  }

  matchFieldPathValues(
    fieldValues: readonly unknown[],
    queryValue: TQueryValue,
    fieldKey?: string,
  ): boolean {
    return fieldValues.some(value =>
      this.match(value as TValue, queryValue, fieldKey),
    );
  }

  validate(_queryValue: unknown): void {}

  validateExpression(
    _expression: Record<string, unknown>,
    operand: TQueryValue,
  ): void {
    this.validate(operand);
  }

  protected validateArrayOperand(
    queryValue: unknown,
    options: { allowOperatorValues?: boolean } = {},
  ): asserts queryValue is unknown[] {
    if (!Array.isArray(queryValue)) {
      this.throwInvalidOperand(`${this.name} needs an array`);
    }
    if (
      !options.allowOperatorValues &&
      queryValue.some(value =>
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        !(value instanceof RegExp) &&
        Object.keys(value).some(key => key.startsWith('$')),
      )
    ) {
      this.throwInvalidOperand(`cannot nest $ under ${this.name}`);
    }
  }

  protected containsRegularExpression(queryValue: unknown): boolean {
    return Array.isArray(queryValue) &&
      queryValue.some(value => value instanceof RegExp);
  }

  protected throwInvalidOperand(message: string, code = 2): never {
    const error = new MongoServerError(message);
    error.code = code;
    throw error;
  }

  protected notImplemented(context: string): never {
    return notImplementedMongo(`Operator ${this.name} does not support ${context}`);
  }
}

function hasStringifiedLookupCollisionRisk(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(hasStringifiedLookupCollisionRisk);
  }
  if (value !== null && typeof value === 'object') return true;
  if (typeof value !== 'string') return true;
  return value === 'true' ||
    value === 'false' ||
    value === 'null' ||
    /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value);
}

export function isOperatorRecord(value: unknown): value is Record<string, any> {
  return value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length > 0 &&
    Object.keys(value).every(key => key.startsWith('$'));
}
