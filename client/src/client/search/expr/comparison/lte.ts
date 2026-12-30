import {
  ComparisonOperator,
  type ComparableValue,
} from './operator';

export class LteOperator extends ComparisonOperator<ComparableValue> {
  readonly name = '$lte';

  protected compareValues(
    foundValue: ComparableValue,
    queryValue: ComparableValue,
  ): boolean {
    return foundValue <= queryValue;
  }
}
