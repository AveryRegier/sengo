import { BaseOperator } from './operator';
import type {
  FieldPathMatchContext,
  IndexEffect,
  OperatorIndexCandidateContext,
} from './operator';

export class ExistsOperator extends BaseOperator<unknown, boolean> {
  readonly name = '$exists';

  match(foundValue: any, queryValue: any): boolean {
    const exists = foundValue !== undefined;
    return queryValue ? exists : !exists;
  }

  matchFieldPath(context: FieldPathMatchContext, queryValue: unknown): boolean {
    return context.exists === Boolean(queryValue);
  }

  indexPredicate(): { residual: true } {
    return { residual: true };
  }

  canContributeIndexCandidates(
    _context: OperatorIndexCandidateContext,
  ): boolean {
    return false;
  }

  indexEffect(): IndexEffect {
    return { kind: 'none' };
  }

  expression(): boolean {
    return this.notImplemented('expression');
  }
}
