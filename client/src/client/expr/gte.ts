import { BaseOperator } from './operator';

export class GteOperator extends BaseOperator {
  readonly name = '$gte';

  match(foundValue: any, queryValue: any): boolean {
    return foundValue >= queryValue;
  }
}
