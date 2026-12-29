export type UpdateOperator = {
  validate?(operand: unknown, path: string): void;
  applyDocument?(
    document: Record<string, any>,
    path: string,
    operand: unknown,
  ): Record<string, any>;
  apply?(
    current: unknown,
    operand: unknown,
    exists: boolean,
    context?: { operationTime: Date },
  ): { value: unknown; remove?: boolean; unchanged?: boolean };
  insertOnly?: boolean;
};
