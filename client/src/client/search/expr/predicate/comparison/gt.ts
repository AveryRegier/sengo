import {
  OrderedComparisonOperator,
  type ComparableValue,
} from './operator';

export class GtOperator extends OrderedComparisonOperator {
  readonly name = '$gt';

  protected compareValues(
    foundValue: ComparableValue,
    queryValue: ComparableValue,
  ): boolean {
    return foundValue > queryValue;
  }

  protected compareOrder(order: number): boolean {
    return order > 0;
  }
}
