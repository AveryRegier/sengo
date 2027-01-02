import { UnaryCompatibilityOperator } from '../compatibilityOperator';

export const toBoolExpressionOperator = new UnaryCompatibilityOperator(
  '$toBool',
  value => value == null ? null : value !== false && value !== 0,
);
