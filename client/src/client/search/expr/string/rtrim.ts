import { TrimExpressionOperator, trimCodePoints } from './trimOperator';

class RtrimExpression extends TrimExpressionOperator {
  readonly name = '$rtrim';

  protected trimDefault(input: string): string {
    return input.trimEnd();
  }

  protected trimCharacters(input: string, chars: string): string {
    return trimCodePoints(input, chars, 'right');
  }
}

export const rtrimExpressionOperator = new RtrimExpression();
