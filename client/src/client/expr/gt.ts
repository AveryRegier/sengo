import { BaseOperator } from './operator';

export class GtOperator extends BaseOperator {
  readonly name = '$gt';

  match(foundValue: any, queryValue: any): boolean {
    return foundValue > queryValue;
  }
}
