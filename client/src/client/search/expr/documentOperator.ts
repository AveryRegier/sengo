import { MongoInvalidArgumentError } from '../../../errors';

export type QueryDocument = Record<string, any>;
export type DocumentMatcher = (
  document: QueryDocument,
  query: QueryDocument,
) => boolean;

export interface DocumentOperator {
  readonly name: string;
  match(
    document: QueryDocument,
    operand: unknown,
    matchesDocument: DocumentMatcher,
  ): boolean;
}

export abstract class ArrayDocumentOperator implements DocumentOperator {
  abstract readonly name: string;

  abstract match(
    document: QueryDocument,
    operand: unknown,
    matchesDocument: DocumentMatcher,
  ): boolean;

  protected clauses(operand: unknown): QueryDocument[] {
    if (!Array.isArray(operand) || operand.length === 0) {
      throw new MongoInvalidArgumentError(
        `${this.name} requires a non-empty array of query expressions`,
      );
    }
    return operand.map(clause => {
      if (clause === null || typeof clause !== 'object' || Array.isArray(clause)) {
        throw new MongoInvalidArgumentError(
          `${this.name} expressions must be query objects`,
        );
      }
      return clause as QueryDocument;
    });
  }
}
