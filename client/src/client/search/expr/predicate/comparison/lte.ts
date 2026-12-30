import {
  OrderedComparisonOperator,
  type ComparableValue,
} from './operator';

export class LteOperator extends OrderedComparisonOperator {
  readonly name = '$lte';

  protected compareValues(
    foundValue: ComparableValue,
    queryValue: ComparableValue,
  ): boolean {
    return foundValue <= queryValue;
  }

  protected compareOrder(order: number): boolean {
    return order <= 0;
  }
}
