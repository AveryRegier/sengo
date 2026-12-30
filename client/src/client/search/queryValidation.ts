import { MongoNotImplementedError } from '../../errors';
import { getOperator } from './expr/index';
import { getDocumentOperator } from './expr/logical';
import { isOperatorRecord } from './expr/predicate/operator';

const nestedQueryOperators = new Set(['$and', '$or', '$nor']);

export function assertSupportedQueryOperators(
  query: Record<string, unknown>,
): void {
  validateQueryDocument(query);
}

function validateQueryDocument(query: Record<string, unknown>): void {
  for (const [field, value] of Object.entries(query)) {
    if (field.startsWith('$')) {
      validateDocumentOperator(field, value);
      continue;
    }
    validateFieldExpression(value);
  }
}

function validateDocumentOperator(name: string, operand: unknown): void {
  if (!getDocumentOperator(name)) {
    unsupported(name);
  }
  if (!nestedQueryOperators.has(name) || !Array.isArray(operand)) return;
  for (const clause of operand) {
    if (isQueryDocument(clause)) validateQueryDocument(clause);
  }
}

function validateFieldExpression(value: unknown): void {
  if (!isOperatorRecord(value)) return;
  for (const [name, operand] of Object.entries(value)) {
    if (name === '$options') continue;
    if (!getOperator(name)) {
      if (getDocumentOperator(name)) {
        validateDocumentOperator(name, operand);
        continue;
      }
      unsupported(name);
    }
    if (name === '$not') validateFieldExpression(operand);
    if (name === '$elemMatch' && isQueryDocument(operand)) {
      if (isOperatorRecord(operand)) {
        if (Object.keys(operand).some(key => getDocumentOperator(key))) {
          validateQueryDocument(operand);
        } else {
          validateFieldExpression(operand);
        }
      } else {
        validateQueryDocument(operand);
      }
    }
  }
}

function isQueryDocument(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function unsupported(name: string): never {
  throw new MongoNotImplementedError(
    `Operator ${name} is not implemented in Sengo`,
  );
}
