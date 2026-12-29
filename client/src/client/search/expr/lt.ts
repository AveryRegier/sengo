import { BaseOperator } from './operator';

export class LtOperator extends BaseOperator {
  readonly name = '$lt';

  match(foundValue: any, queryValue: any): boolean {
    return foundValue < queryValue;
  }
}
