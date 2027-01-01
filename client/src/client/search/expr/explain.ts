import { QueryOptimizer } from '../queryOptimizer';
import { getOperator, operatorExpressionEntries } from './index';
import { getDocumentOperator } from './logical';
import { norIndexPredicates } from './logical/nor';
import { isRegularExpression } from './predicate/regex';
import { bsonValueEquals } from '../../../util/bsonValue';
import type {
  IndexEffect,
  SelectedIndexEffectContext,
} from './predicate/operator';

type QueryExpressionStat = {
  field: string;
  operator: string;
  implemented: boolean;
  appliedAt: 'index' | 'postLoad' | 'notApplied';
  indexEffect: IndexEffect;
  postLoadVerification: boolean;
  note?: string;
};

export function describeQueryExpressions(
  field: string,
  value: any,
  indexPredicates: Record<string, unknown>,
  selectedIndexes?:
    | SelectedIndexEffectContext
    | readonly SelectedIndexEffectContext[],
): QueryExpressionStat[] {
  const indexContexts = selectedIndexes === undefined
    ? []
    : Array.isArray(selectedIndexes)
      ? selectedIndexes
      : [selectedIndexes];
  const selectedIndex = indexContexts.find(context =>
    context.fields.includes(field)
  );
  const indexValue = indexPredicates[field];
  const fieldIsIndexed =
    Object.prototype.hasOwnProperty.call(indexPredicates, field) &&
    bsonValueEquals(indexValue, value);

  if (field.startsWith('$') && !getDocumentOperator(field)) {
    return [queryStat(
      field,
      field,
      false,
      'notApplied',
      `unsupported operator ${field} in Sengo`,
    )];
  }

  if (field === '$expr') {
    return [queryStat(
      field,
      field,
      true,
      'postLoad',
      'expression evaluated after load',
      { kind: 'none' },
    )];
  }

  if (field === '$or') {
    const indexedPredicate = QueryOptimizer.fullyIndexableOrPredicate(value);
    const orIndex = indexedPredicate
      ? indexContexts.find(context =>
        context.fields.includes(indexedPredicate[0])
      )
      : undefined;
    const appliedAtIndex = indexedPredicate !== undefined &&
      bsonValueEquals(indexPredicates[indexedPredicate[0]], indexedPredicate[1]);
    const indexEffect = indexedPredicate === undefined
      ? { kind: 'none' as const }
      : QueryOptimizer.indexEffectForExpression(
          indexedPredicate[0],
          indexedPredicate[1],
          '$in',
          indexedPredicate[1].$in,
          indexPredicates[indexedPredicate[0]],
          orIndex,
        );
    const unionIndexed = Array.isArray(value) &&
      value.length > 0 &&
      value.every(clause =>
        clause !== null &&
        typeof clause === 'object' &&
        !Array.isArray(clause) &&
        queryHasSelectedSource(
          clause as Record<string, unknown>,
          indexContexts,
        )
      );
    const unionIndexEffect: IndexEffect = appliedAtIndex
      ? indexEffect
      : unionIndexed
        ? { kind: 'narrowing', entryKeys: [] }
        : indexEffect;
    return [queryStat(
      field,
      field,
      true,
      appliedAtIndex || unionIndexed ? 'index' : 'postLoad',
      appliedAtIndex
        ? 'equality index covered all $or branches'
        : unionIndexed
          ? 'candidate union covered all indexed $or branches; evaluated after load'
          : 'top-level $or evaluated after load',
      unionIndexEffect,
    )];
  }

  if (field === '$and' || field === '$nor') {
    const norPrefilterField = field === '$nor' &&
      Array.isArray(value) &&
      norIndexPredicates(value).find(([candidateField, predicate]) => {
        const indexed = indexPredicates[candidateField];
        return indexed !== null &&
          typeof indexed === 'object' &&
          bsonValueEquals(
            (indexed as Record<string, unknown>).$eq,
            predicate.$eq,
          );
      })?.[0];
    const hasNorPrefilter = norPrefilterField !== undefined;
    const norIndex = norPrefilterField
      ? indexContexts.find(context =>
        context.fields.includes(norPrefilterField)
      )
      : undefined;
    const expressions = [queryStat(
      field,
      field,
      true,
      'postLoad',
      hasNorPrefilter
        ? 'equality index narrowed candidates; $nor evaluated after load'
        : `top-level ${field} evaluated after load`,
      norIndex && hasNorPrefilter
        ? { kind: 'narrowing', entryKeys: [...norIndex.entryKeys] }
        : { kind: 'none' },
    )];
    if (!Array.isArray(value)) return expressions;

    return [
      ...expressions,
      ...value.flatMap((clause: unknown) => {
        if (clause === null || typeof clause !== 'object' || Array.isArray(clause)) return [];
        return Object.entries(clause).flatMap(([clauseField, clauseValue]) =>
          describeQueryExpressions(
            clauseField,
            clauseValue,
            field === '$nor' ? {} : indexPredicates,
            field === '$nor' ? undefined : indexContexts,
          ),
        );
      }),
    ];
  }

  if (value === undefined || value === null || isRegularExpression(value)) {
    const operator = isRegularExpression(value) ? '$regex' : '$eq';
    return [directValueStat(
      field,
      operator,
      fieldIsIndexed,
      value,
      value,
      selectedIndex,
    )];
  }

  if (typeof value === 'object' && !Array.isArray(value)) {
    const entries = operatorExpressionEntries(value);
    if (entries.length === 0) {
      return [directValueStat(
        field,
        '$eq',
        fieldIsIndexed,
        value,
        value,
        selectedIndex,
      )];
    }

    return entries.map(([name, operand]) => {
      const operator = getOperator(name);
      const implemented = operator !== undefined;
      const appliedAtIndex = operator?.appliedAtIndex(indexValue, operand) === true;
      const prefilterNote = operator?.indexPrefilterNote(indexValue, value);
      const indexEffect = QueryOptimizer.indexEffectForExpression(
        field,
        value,
        name,
        operand,
        indexValue,
        selectedIndex,
      );
      return queryStat(
        field,
        name,
        implemented,
        implemented ? (appliedAtIndex ? 'index' : 'postLoad') : 'notApplied',
        implemented
          ? (appliedAtIndex
            ? 'field matched index key'
            : prefilterNote ?? 'field filtered after load')
          : `unsupported operator ${name} in Sengo${operand !== undefined
            ? `: ${JSON.stringify(operand)}`
            : ''}`,
        indexEffect,
      );
    });
  }

  return [directValueStat(
    field,
    '$eq',
    fieldIsIndexed,
    value,
    value,
    selectedIndex,
  )];
}

function queryHasSelectedSource(
  query: Record<string, unknown>,
  contexts: readonly SelectedIndexEffectContext[],
): boolean {
  return Object.entries(query).some(([field, value]) => {
    if (field === '$and' && Array.isArray(value)) {
      return value.some(clause =>
        clause !== null &&
        typeof clause === 'object' &&
        !Array.isArray(clause) &&
        queryHasSelectedSource(
          clause as Record<string, unknown>,
          contexts,
        )
      );
    }
    if (field === '$or' && Array.isArray(value)) {
      return value.length > 0 && value.every(clause =>
        clause !== null &&
        typeof clause === 'object' &&
        !Array.isArray(clause) &&
        queryHasSelectedSource(
          clause as Record<string, unknown>,
          contexts,
        )
      );
    }
    return !field.startsWith('$') &&
      contexts.some(context => context.fields.includes(field));
  });
}

function directValueStat(
  field: string,
  operator: string,
  fieldIsIndexed: boolean,
  expressionValue: unknown,
  queryValue: unknown,
  selectedIndex?: SelectedIndexEffectContext,
): QueryExpressionStat {
  const handler = getOperator(operator);
  const expression = expressionValue !== null &&
      typeof expressionValue === 'object' &&
      !Array.isArray(expressionValue)
    ? expressionValue as Record<string, unknown>
    : {};
  const indexEffect = handler
    ? {
        ...QueryOptimizer.indexEffectForExpression(
          field,
          expression,
          operator,
          queryValue,
          fieldIsIndexed
            ? { [operator]: queryValue }
            : undefined,
          selectedIndex,
        ),
      }
    : { kind: 'none' as const };
  return queryStat(
    field,
    operator,
    true,
    fieldIsIndexed ? 'index' : 'postLoad',
    fieldIsIndexed ? 'field matched index key' : 'field filtered after load',
    indexEffect,
  );
}

function queryStat(
  field: string,
  operator: string,
  implemented: boolean,
  appliedAt: QueryExpressionStat['appliedAt'],
  note: string,
  indexEffect: IndexEffect = { kind: 'none' },
): QueryExpressionStat {
  return {
    field,
    operator,
    implemented,
    appliedAt,
    indexEffect,
    postLoadVerification: true,
    note,
  };
}
