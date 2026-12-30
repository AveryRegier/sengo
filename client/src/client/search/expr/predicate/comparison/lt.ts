import {
  ComparisonOperator,
  type ComparableValue,
} from './operator';

export class LtOperator extends ComparisonOperator<ComparableValue> {
  readonly name = '$lt';

  protected compareValues(
    foundValue: ComparableValue,
    queryValue: ComparableValue,
  ): boolean {
    return foundValue < queryValue;
  }
}
