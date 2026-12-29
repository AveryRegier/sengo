export type UpdateOperator = {
  validate?(operand: unknown): void;
  apply(
    current: unknown,
    operand: unknown,
    exists: boolean,
  ): { value: unknown; remove?: boolean; unchanged?: boolean };
  insertOnly?: boolean;
};
