import { TrimExpressionOperator, trimCodePoints } from './trimOperator';

class LtrimExpression extends TrimExpressionOperator {
  readonly name = '$ltrim';

  protected trimDefault(input: string): string {
    return input.trimStart();
  }

  protected trimCharacters(input: string, chars: string): string {
    return trimCodePoints(input, chars, 'left');
  }
}

export const ltrimExpressionOperator = new LtrimExpression();
