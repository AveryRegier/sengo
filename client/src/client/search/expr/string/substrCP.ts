import type { ExpressionContext } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import {
  convertToString,
  isNullish,
  requireIntegralIndex,
  StringExpressionOperator,
} from './operator';

type SubstrCpOperand = [unknown, unknown, unknown];

class SubstrCpExpressionOperator
  extends StringExpressionOperator<SubstrCpOperand> {
  readonly name = '$substrCP';

  protected childrenOf(operand: SubstrCpOperand): unknown[] {
    return operand;
  }

  protected evaluateNormalized(
    operand: SubstrCpOperand,
    context: ExpressionContext,
  ): unknown {
    const [rawInput, rawStart, rawCount] = operand.map(value =>
      context.evaluator.evaluate(
        context.document,
        value,
        context.variables,
        true,
      ),
    );
    const input = isNullish(rawInput)
      ? ''
      : convertToString(rawInput, {
          name: this.name,
          errorCode: 16007,
        });
    const start = requireIntegralIndex(rawStart, {
      codeForType: 34450,
      codeForIntegral: 34451,
      codeForNonnegative: 34455,
      kind: 'starting index',
    });
    const count = requireIntegralIndex(rawCount, {
      codeForType: 34452,
      codeForIntegral: 34453,
      codeForNonnegative: 34454,
      kind: 'length',
    });
    return Array.from(input).slice(start, start + count).join('');
  }

  protected normalize(operand: unknown): SubstrCpOperand {
    if (!Array.isArray(operand) || operand.length !== 3) {
      throw expressionError(
        16020,
        `Expression ${this.name} takes exactly 3 arguments`,
      );
    }
    return operand as SubstrCpOperand;
  }
}

export const substrCpExpressionOperator = new SubstrCpExpressionOperator();
