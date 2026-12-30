import { AndDocumentOperator } from './and';
import { ExprDocumentOperator } from '../expr';
import { NorDocumentOperator } from './nor';
import { OrDocumentOperator } from './or';
import type { DocumentOperator, QueryDocument } from './operator';

const documentOperators: Readonly<Record<
  string,
  DocumentOperator<QueryDocument>
>> = {
  $expr: new ExprDocumentOperator(),
  $and: new AndDocumentOperator(),
  $or: new OrDocumentOperator(),
  $nor: new NorDocumentOperator(),
};

export function getDocumentOperator(
  name: string,
): DocumentOperator<QueryDocument> | undefined {
  return documentOperators[name];
}

export function getDocumentOperatorForEntry(
  key: string,
  value: unknown,
): { operator: DocumentOperator<QueryDocument>; operand: unknown } | undefined {
  const operator = getDocumentOperator(key);
  if (operator) return { operator, operand: value };

  if (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    '$or' in value
  ) {
    return {
      operator: documentOperators.$or,
      operand: (value as Record<string, unknown>).$or,
    };
  }
  return undefined;
}
