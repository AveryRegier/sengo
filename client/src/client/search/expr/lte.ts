import { BaseOperator } from './operator';

export class LteOperator extends BaseOperator {
  readonly name = '$lte';

  match(foundValue: any, queryValue: any): boolean {
    return foundValue <= queryValue;
  }
}
