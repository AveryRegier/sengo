import { BaseOperator } from './operator';
import type { FieldPathMatchContext } from './operator';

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

  expression(): boolean {
    return this.notImplemented('expression');
  }
}
