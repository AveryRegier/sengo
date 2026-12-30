import {
  ComparisonOperator,
  type ComparableValue,
} from './operator';

export class GteOperator extends ComparisonOperator<ComparableValue> {
  readonly name = '$gte';

  protected compareValues(
    foundValue: ComparableValue,
    queryValue: ComparableValue,
  ): boolean {
    return foundValue >= queryValue;
  }
}
