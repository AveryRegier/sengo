import { BaseOperator } from './operator';

export type ModOperands = [number, number];

export class ModOperator extends BaseOperator<number, ModOperands> {
  readonly name = '$mod';
  readonly canApplyAt = 'index' as const;

  validate(queryValue: unknown): asserts queryValue is ModOperands {
    if (!Array.isArray(queryValue)) {
      this.throwInvalidOperand('$mod needs to be an array');
    }
    if (queryValue.length < 2) {
      this.throwInvalidOperand('$mod not enough elements');
    }
    if (queryValue.length > 2) {
      this.throwInvalidOperand('$mod has too many elements');
    }

    const [divisor, remainder] = queryValue;
    if (typeof divisor !== 'number') {
      this.throwInvalidOperand('$mod divisor not a number');
    }
    if (!Number.isFinite(divisor)) {
      this.throwInvalidOperand('$mod divisor value is invalid');
    }
    if (divisor === 0) {
      this.throwInvalidOperand('$mod divisor cannot be 0');
    }
    if (typeof remainder !== 'number') {
      this.throwInvalidOperand('$mod remainder not a number');
    }
    if (!Number.isFinite(remainder)) {
      this.throwInvalidOperand('$mod remainder value is invalid');
    }
  }

  match(fieldValue: unknown, queryValue: unknown): boolean {
    this.validate(queryValue);
    const [divisor, remainder] = queryValue.map(Math.trunc) as ModOperands;
    const candidates = Array.isArray(fieldValue) ? fieldValue : [fieldValue];
    return candidates.some(candidate =>
      typeof candidate === 'number' &&
      Number.isFinite(candidate) &&
      Math.trunc(candidate) % divisor === remainder,
    );
  }

  compare(fieldValue: unknown, queryValue: unknown): boolean {
    return this.match(fieldValue, queryValue);
  }

  requiresPostLoad(): boolean {
    return true;
  }

  indexPredicate(
    _expression: Record<string, unknown>,
    queryValue: unknown,
  ): { predicate: Record<string, unknown>; residual: boolean } {
    this.validate(queryValue);
    return {
      predicate: { [this.name]: queryValue },
      residual: true,
    };
  }
}
