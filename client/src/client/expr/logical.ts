import { AndDocumentOperator } from './and';
import { ExprDocumentOperator } from './expr';
import { NorDocumentOperator } from './nor';
import { OrDocumentOperator } from './or';
import type { DocumentOperator } from './documentOperator';

const documentOperators: Readonly<Record<string, DocumentOperator>> = {
  $expr: new ExprDocumentOperator(),
  $and: new AndDocumentOperator(),
  $or: new OrDocumentOperator(),
  $nor: new NorDocumentOperator(),
};

export function getDocumentOperator(name: string): DocumentOperator | undefined {
  return documentOperators[name];
}

export function getDocumentOperatorForEntry(
  key: string,
  value: unknown,
): { operator: DocumentOperator; operand: unknown } | undefined {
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
