import { TrimExpressionOperator, trimCodePoints } from './trimOperator';

class TrimExpression extends TrimExpressionOperator {
  readonly name = '$trim';

  protected trimDefault(input: string): string {
    return input.trim();
  }

  protected trimCharacters(input: string, chars: string): string {
    return trimCodePoints(input, chars, 'both');
  }
}

export const trimExpressionOperator = new TrimExpression();
