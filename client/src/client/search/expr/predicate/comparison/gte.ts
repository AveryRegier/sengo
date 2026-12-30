import {
  OrderedComparisonOperator,
  type ComparableValue,
} from './operator';

export class GteOperator extends OrderedComparisonOperator {
  readonly name = '$gte';

  protected compareValues(
    foundValue: ComparableValue,
    queryValue: ComparableValue,
  ): boolean {
    return foundValue >= queryValue;
  }

  protected compareOrder(order: number): boolean {
    return order >= 0;
  }
}
