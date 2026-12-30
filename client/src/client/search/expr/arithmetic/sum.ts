import { resolveFieldPath } from '../../../../util/fieldPath';
import { ArithmeticExpressionOperator } from './operator';

export const sumExpressionOperator = new ArithmeticExpressionOperator({
  name: '$sum',
  acceptScalar: true,
  flattenSingleArray: true,
  nullBehavior: 'ignore',
  invalidBehavior: 'ignore',
  nonNumericCode: 14,
  evaluate: values =>
    values.reduce<number>((sum, value) => sum + (value as number), 0),
});

export function evaluateSum(
  document: Record<string, unknown>,
  expression: string | string[],
): number {
  const expressions = Array.isArray(expression) ? expression : [expression];
  const values = expressions.map(path => {
    const resolution = resolveFieldPath(document, path.slice(1));
    return resolution.exists ? resolution.values[0]?.value : undefined;
  });
  return sumExpressionOperator.evaluateValues(values) as number;
}
