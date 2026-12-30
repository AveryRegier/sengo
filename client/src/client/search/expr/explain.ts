import { QueryOptimizer } from '../queryOptimizer';
import { getOperator, operatorExpressionEntries } from './index';
import { getDocumentOperator } from './logical';
import { norIndexPredicates } from './logical/nor';
import { isRegularExpression } from './predicate/regex';
import { bsonValueEquals } from '../../../util/bsonValue';

type QueryExpressionStat = {
  field: string;
  operator: string;
  implemented: boolean;
  appliedAt: 'index' | 'postLoad' | 'notApplied';
  note?: string;
};

export function describeQueryExpressions(
  field: string,
  value: any,
  indexPredicates: Record<string, unknown>,
): QueryExpressionStat[] {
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
    return [queryStat(field, field, true, 'postLoad', 'expression evaluated after load')];
  }

  if (field === '$or') {
    const indexedPredicate = QueryOptimizer.fullyIndexableOrPredicate(value);
    const appliedAtIndex = indexedPredicate !== undefined &&
      bsonValueEquals(indexPredicates[indexedPredicate[0]], indexedPredicate[1]);
    return [queryStat(
      field,
      field,
      true,
      appliedAtIndex ? 'index' : 'postLoad',
      appliedAtIndex
        ? 'equality index covered all $or branches'
        : 'top-level $or evaluated after load',
    )];
  }

  if (field === '$and' || field === '$nor') {
    const hasNorPrefilter = field === '$nor' &&
      Array.isArray(value) &&
      norIndexPredicates(value).some(([candidateField, predicate]) => {
        const indexed = indexPredicates[candidateField];
        return indexed !== null &&
          typeof indexed === 'object' &&
          bsonValueEquals(
            (indexed as Record<string, unknown>).$eq,
            predicate.$eq,
          );
      });
    const expressions = [queryStat(
      field,
      field,
      true,
      'postLoad',
      hasNorPrefilter
        ? 'equality index narrowed candidates; $nor evaluated after load'
        : `top-level ${field} evaluated after load`,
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
          ),
        );
      }),
    ];
  }

  if (value === undefined || value === null || isRegularExpression(value)) {
    const operator = isRegularExpression(value) ? '$regex' : '$eq';
    return [directValueStat(field, operator, fieldIsIndexed)];
  }

  if (typeof value === 'object' && !Array.isArray(value)) {
    const entries = operatorExpressionEntries(value);
    if (entries.length === 0) {
      return [directValueStat(field, '$eq', fieldIsIndexed)];
    }

    return entries.map(([name, operand]) => {
      const operator = getOperator(name);
      const implemented = operator !== undefined;
      const appliedAtIndex = operator?.appliedAtIndex(indexValue, operand) === true;
      const prefilterNote = operator?.indexPrefilterNote(indexValue, value);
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
      );
    });
  }

  return [directValueStat(field, '$eq', fieldIsIndexed)];
}

function directValueStat(
  field: string,
  operator: string,
  fieldIsIndexed: boolean,
): QueryExpressionStat {
  return queryStat(
    field,
    operator,
    true,
    fieldIsIndexed ? 'index' : 'postLoad',
    fieldIsIndexed ? 'field matched index key' : 'field filtered after load',
  );
}

function queryStat(
  field: string,
  operator: string,
  implemented: boolean,
  appliedAt: QueryExpressionStat['appliedAt'],
  note: string,
): QueryExpressionStat {
  return { field, operator, implemented, appliedAt, note };
}
