import type { ExpressionContext } from '../expressionOperator';
import {
  ArrayExpressionOperator,
  evaluateExpression,
  isRecord,
  requireArray,
  withVariable,
} from './operator';

type MapOperand = { input: unknown; as?: unknown; in: unknown };

class MapExpressionOperator extends ArrayExpressionOperator<MapOperand> {
  readonly name = '$map';

  protected childrenOf(operand: MapOperand): unknown[] {
    return [operand.input, operand.in];
  }

  protected evaluateNormalized(
    operand: MapOperand,
    context: ExpressionContext,
  ): unknown {
    const input = evaluateExpression(context, operand.input);
    if (input === null || input === undefined) return null;
    requireArray(input, 16883, 'input to $map must be an array');
    const variable = operand.as === undefined ? 'this' : String(operand.as);
    return input.map(value =>
      evaluateExpression(
        context,
        operand.in,
        withVariable(context, variable, value),
      ),
    );
  }

  protected normalize(operand: unknown): MapOperand {
    if (!isRecord(operand)) {
      return this.invalid(16879, '$map requires an object argument');
    }
    if (!Object.prototype.hasOwnProperty.call(operand, 'input')) {
      return this.invalid(16880, "Missing 'input' parameter");
    }
    if (!Object.prototype.hasOwnProperty.call(operand, 'in')) {
      return this.invalid(16882, "Missing 'in' parameter");
    }
    const unknown = Object.keys(operand).find(
      key => !['input', 'as', 'in'].includes(key),
    );
    if (unknown !== undefined) {
      return this.invalid(16879, `Unrecognized parameter: ${unknown}`);
    }
    return operand as MapOperand;
  }
}

export const mapExpressionOperator = new MapExpressionOperator();
