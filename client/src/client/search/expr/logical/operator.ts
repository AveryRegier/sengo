import { MongoInvalidArgumentError } from '../../../../errors';

export type QueryDocument<T = unknown> = Record<string, T>;
export type DocumentMatcher<
  TDocument extends QueryDocument = QueryDocument,
> = (
  document: TDocument,
  query: TDocument,
) => boolean;

export interface DocumentOperator<
  TDocument extends QueryDocument = QueryDocument,
  TOperand = unknown,
> {
  readonly name: string;
  match(
    document: TDocument,
    operand: TOperand,
    matchesDocument: DocumentMatcher<TDocument>,
  ): boolean;
}

export abstract class ArrayDocumentOperator<
  TDocument extends QueryDocument = QueryDocument,
> implements DocumentOperator<TDocument> {
  abstract readonly name: string;

  match(
    document: TDocument,
    operand: unknown,
    matchesDocument: DocumentMatcher<TDocument>,
  ): boolean {
    return this.evaluateClauses(
      document,
      this.clauses(operand),
      matchesDocument,
    );
  }

  protected abstract evaluateClauses(
    document: TDocument,
    clauses: TDocument[],
    matchesDocument: DocumentMatcher<TDocument>,
  ): boolean;

  protected clauses(operand: unknown): TDocument[] {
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
      return clause as TDocument;
    });
  }
}
