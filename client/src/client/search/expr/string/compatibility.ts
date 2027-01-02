import type { ExpressionContext, ExpressionOperator } from '../expressionOperator';
import { expressionError } from '../expressionOperator';
import { requireString } from './operator';

type StringArguments = unknown[];

abstract class StringArgumentsOperator implements ExpressionOperator {
  abstract readonly name: string;

  children(operand: unknown): unknown[] {
    return this.arguments(operand);
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    return this.evaluateArguments(this.arguments(operand), context);
  }

  validate(operand: unknown): void {
    this.arguments(operand);
  }

  protected abstract evaluateArguments(
    args: StringArguments,
    context: ExpressionContext,
  ): unknown;

  protected arguments(operand: unknown): StringArguments {
    if (!Array.isArray(operand) || operand.length < 2 || operand.length > 4) {
      throw expressionError(16020, `Expression ${this.name} takes 2 to 4 arguments`);
    }
    return operand;
  }
}

class IndexOfBytesExpressionOperator extends StringArgumentsOperator {
  readonly name = '$indexOfBytes';

  protected evaluateArguments(args: StringArguments, context: ExpressionContext): unknown {
    const [rawInput, rawSearch, rawStart, rawEnd] = args.map(value => context.evaluate(value));
    if (rawInput == null || rawSearch == null) return null;
    requireString(rawInput, this.name, 40095);
    requireString(rawSearch, this.name, 40096);
    const input = Buffer.from(rawInput, 'utf8');
    const search = Buffer.from(rawSearch, 'utf8');
    const start = rawStart === undefined ? 0 : byteIndex(rawStart, 40097);
    const end = rawEnd === undefined ? input.length : byteIndex(rawEnd, 40098);
    if (end < start) {
      throw expressionError(40099, 'end index must be greater than or equal to start index');
    }
    const index = input.subarray(start, end).indexOf(search);
    return index < 0 ? -1 : start + index;
  }
}

class StrLenBytesExpressionOperator implements ExpressionOperator {
  readonly name = '$strLenBytes';

  children(operand: unknown): unknown[] {
    return [operand];
  }

  evaluate(operand: unknown, context: ExpressionContext): unknown {
    const value = context.evaluate(operand);
    requireString(value, this.name, 34473);
    return Buffer.byteLength(value, 'utf8');
  }

  validate(): void {}
}

class SubstrBytesExpressionOperator extends StringArgumentsOperator {
  readonly name = '$substrBytes';

  protected arguments(operand: unknown): StringArguments {
    if (!Array.isArray(operand) || operand.length !== 3) {
      throw expressionError(16020, 'Expression $substrBytes takes exactly 3 arguments');
    }
    return operand;
  }

  protected evaluateArguments(args: StringArguments, context: ExpressionContext): unknown {
    const [rawInput, rawStart, rawLength] = args.map(value => context.evaluate(value));
    if (rawInput == null) return '';
    requireString(rawInput, this.name, 28660);
    const start = byteIndex(rawStart, 28661);
    const length = byteIndex(rawLength, 28662);
    const bytes = Buffer.from(rawInput, 'utf8');
    const end = Math.min(start + length, bytes.length);
    if (!isUtf8Boundary(bytes, start)) {
      throw expressionError(28656, 'starting index is a UTF-8 continuation byte');
    }
    if (!isUtf8Boundary(bytes, end)) {
      throw expressionError(28657, 'ending index is in the middle of a UTF-8 character');
    }
    return bytes.subarray(start, end).toString('utf8');
  }
}

class StrcasecmpExpressionOperator extends StringArgumentsOperator {
  readonly name = '$strcasecmp';

  protected arguments(operand: unknown): StringArguments {
    if (!Array.isArray(operand) || operand.length !== 2) {
      throw expressionError(16020, 'Expression $strcasecmp takes exactly 2 arguments');
    }
    return operand;
  }

  protected evaluateArguments(args: StringArguments, context: ExpressionContext): unknown {
    const [left, right] = args.map(value => context.evaluate(value));
    if (left == null || right == null) return null;
    requireString(left, this.name, 34471);
    requireString(right, this.name, 34472);
    const a = left.toLowerCase();
    const b = right.toLowerCase();
    return a < b ? -1 : a > b ? 1 : 0;
  }
}

class SubstrExpressionOperator extends StringArgumentsOperator {
  readonly name = '$substr';

  protected arguments(operand: unknown): StringArguments {
    if (!Array.isArray(operand) || operand.length !== 3) {
      throw expressionError(16020, 'Expression $substr takes exactly 3 arguments');
    }
    return operand;
  }

  protected evaluateArguments(args: StringArguments, context: ExpressionContext): unknown {
    const [input, start, length] = args.map(value => context.evaluate(value));
    if (input == null) return '';
    requireString(input, this.name, 16007);
    const offset = byteIndex(start, 50752);
    if (typeof length !== 'number' || !Number.isInteger(length)) {
      throw expressionError(50753, 'length must be an integer');
    }
    const bytes = Buffer.from(input, 'utf8');
    return bytes.subarray(offset, length < 0 ? undefined : offset + length).toString('utf8');
  }
}

function byteIndex(value: unknown, code: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw expressionError(code, 'index must be a non-negative integer');
  }
  return value;
}

function isUtf8Boundary(bytes: Buffer, index: number): boolean {
  if (index <= 0 || index >= bytes.length) return true;
  return (bytes[index] & 0xc0) !== 0x80;
}

export const indexOfBytesExpressionOperator = new IndexOfBytesExpressionOperator();
export const strLenBytesExpressionOperator = new StrLenBytesExpressionOperator();
export const substrBytesExpressionOperator = new SubstrBytesExpressionOperator();
export const strcasecmpExpressionOperator = new StrcasecmpExpressionOperator();
export const substrExpressionOperator = new SubstrExpressionOperator();

export const regexCompatibilityOperators: Record<string, ExpressionOperator> = {
  $regexFind: createRegexOperator('$regexFind', 'find'),
  $regexFindAll: createRegexOperator('$regexFindAll', 'findAll'),
  $regexMatch: createRegexOperator('$regexMatch', 'match'),
  $replaceOne: createRegexOperator('$replaceOne', 'replace'),
  $split: {
    name: '$split',
    children(operand: unknown): unknown[] {
      return Array.isArray(operand) ? operand : [];
    },
    validate(operand: unknown): void {
      if (!Array.isArray(operand) || operand.length !== 2) {
        throw expressionError(16020, 'Expression $split takes exactly 2 arguments');
      }
    },
    evaluate(operand: unknown, context: ExpressionContext): unknown {
      this.validate(operand);
      const [input, separator] = (operand as unknown[]).map(value => context.evaluate(value));
      requireString(input, '$split', 40085);
      if (typeof separator === 'string') {
        if (separator.length === 0) {
          throw expressionError(40086, 'split delimiter must not be empty');
        }
        return input.split(separator);
      }
      if (!(separator instanceof RegExp)) {
        throw expressionError(40087, 'split delimiter must be a string or regex');
      }
      const regex = new RegExp(
        separator.source,
        uniqueFlags(separator.flags.replace(/[gy]/g, '') + 'g'),
      );
      return input.split(regex);
    },
  },
};

function createRegexOperator(
  name: string,
  operation: 'find' | 'findAll' | 'match' | 'replace',
): ExpressionOperator {
  return {
    name,
    children(operand: unknown): unknown[] {
      return isRecord(operand)
        ? Object.values(operand)
        : [];
    },
    validate(operand: unknown): void {
      if (!isRecord(operand)) {
        throw expressionError(16020, `Expression ${name} requires an object`);
      }
      const required = operation === 'replace'
        ? ['input', 'find', 'replacement']
        : ['input', 'regex'];
      for (const field of required) {
        if (!(field in operand)) {
          throw expressionError(9, `Missing '${field}' parameter to ${name}`);
        }
      }
    },
    evaluate(operand: unknown, context: ExpressionContext): unknown {
      this.validate(operand);
      const args = operand as Record<string, unknown>;
      const input = context.evaluate(args.input);
      if (input == null) return operation === 'findAll' ? [] : null;
      requireString(input, name, 40090);

      if (operation === 'replace') {
        const find = context.evaluate(args.find);
        const replacement = context.evaluate(args.replacement);
        requireString(replacement, name, 51746);
        if (typeof find === 'string') {
          const index = input.indexOf(find);
          return index < 0
            ? input
            : `${input.slice(0, index)}${replacement}${input.slice(index + find.length)}`;
        }
        if (!(find instanceof RegExp)) {
          throw expressionError(51745, 'find must be a string or regex');
        }
        const single = new RegExp(find.source, find.flags.replace(/[gy]/g, ''));
        return input.replace(single, replacement);
      }

      const regexValue = context.evaluate(args.regex);
      const regex = createRegex(regexValue, args.options === undefined
        ? ''
        : context.evaluate(args.options), name);
      if (operation === 'match') return regex.test(input);

      const matches: RegExpMatchArray[] = [];
      const global = new RegExp(regex.source, uniqueFlags(`${regex.flags}g`));
      for (const match of input.matchAll(global)) matches.push(match);
      const result = matches.map(match => ({
        match: match[0],
        idx: Array.from(input.slice(0, match.index ?? 0)).length,
        captures: match.slice(1).map(value => value ?? null),
      }));
      return operation === 'findAll' ? result : result[0] ?? null;
    },
  };
}

function createRegex(pattern: unknown, options: unknown, name: string): RegExp {
  if (typeof options !== 'string') {
    throw expressionError(51108, `${name} options must be a string`);
  }
  const source = pattern instanceof RegExp
    ? pattern.source
    : typeof pattern === 'string'
      ? pattern
      : undefined;
  if (source === undefined) {
    throw expressionError(51107, `${name} regex must be a string or regex`);
  }
  try {
    const flags = pattern instanceof RegExp ? pattern.flags : '';
    return new RegExp(source, uniqueFlags(flags.replace(/[gy]/g, '') + options));
  } catch {
    throw expressionError(51111, `${name} received an invalid regex`);
  }
}

function uniqueFlags(flags: string): string {
  return [...new Set(flags)].join('');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export const stringCompatibilityOperators: Record<string, ExpressionOperator> = {
  $indexOfBytes: indexOfBytesExpressionOperator,
  $strLenBytes: strLenBytesExpressionOperator,
  $substrBytes: substrBytesExpressionOperator,
  $strcasecmp: strcasecmpExpressionOperator,
  $substr: substrExpressionOperator,
  ...regexCompatibilityOperators,
};
