import type { ExpressionContext } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import {
  bsonTypeName,
  isNullish,
  requireObjectArgument,
  StringExpressionOperator,
} from './operator';

type ReplaceAllOperand = {
  input: unknown;
  find: unknown;
  replacement: unknown;
};

class ReplaceAllExpressionOperator
  extends StringExpressionOperator<ReplaceAllOperand> {
  readonly name = '$replaceAll';

  protected childrenOf(operand: ReplaceAllOperand): unknown[] {
    return [operand.input, operand.find, operand.replacement];
  }

  protected evaluateNormalized(
    operand: ReplaceAllOperand,
    context: ExpressionContext,
  ): unknown {
    const values = this.childrenOf(operand).map(value =>
      context.evaluator.evaluate(
        context.document,
        value,
        context.variables,
        true,
      ),
    );
    const [input, find, replacement] = values;
    this.requireString(input, 'input', 51746);
    this.requireString(find, 'find', 51745);
    this.requireString(replacement, 'replacement', 51744);
    if (isNullish(input) || isNullish(find) || isNullish(replacement)) {
      return null;
    }
    if (find === '') {
      const points = Array.from(input as string);
      return replacement + points.join(replacement as string) + replacement;
    }
    return (input as string).split(find as string).join(replacement as string);
  }

  protected normalize(operand: unknown): ReplaceAllOperand {
    return requireObjectArgument(
      operand,
      this.name,
      ['input', 'find', 'replacement'],
      {
        nonObject: 51751,
        required: {
          input: 51749,
          find: 51748,
          replacement: 51747,
        },
        unknown: 51750,
      },
    ) as ReplaceAllOperand;
  }

  private requireString(
    value: unknown,
    field: 'input' | 'find' | 'replacement',
    code: number,
  ): void {
    if (!isNullish(value) && typeof value !== 'string') {
      throw expressionError(
        code,
        `${this.name} requires that '${field}' be a string, found: ${bsonTypeName(value)}`,
      );
    }
  }
}

export const replaceAllExpressionOperator =
  new ReplaceAllExpressionOperator();
