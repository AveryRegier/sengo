import { MongoServerError } from '../../../../errors';
import { BaseOperator } from './operator';
import type {
  OperatorIndexEffectContext,
} from './operator';

const supportedFlags = new Set(['i', 'm', 's', 'x']);

export type RegexOperatorOperand = {
  pattern: string | RegExp;
  options?: unknown;
};

export function isRegularExpression(value: unknown): value is RegExp {
  return value instanceof RegExp;
}

export function normalizeRegexExpression(
  expression: Record<string, unknown>,
): Array<[string, unknown]> {
  validateRegexExpression(expression);
  return Object.entries(expression)
    .filter(([name]) => name !== '$options')
    .map(([name, operand]) => name === '$regex'
      ? [name, { pattern: operand, options: expression.$options }]
      : [name, operand]);
}

export function validateRegexExpression(expression: Record<string, unknown>): void {
  const hasRegex = Object.prototype.hasOwnProperty.call(expression, '$regex');
  const hasOptions = Object.prototype.hasOwnProperty.call(expression, '$options');

  if (hasOptions && !hasRegex) {
    throw serverError('$options needs a $regex', 2);
  }
  if (!hasRegex) return;

  compileRegex(expression.$regex, expression.$options);
}

export function matchesRegex(value: unknown, operand: unknown): boolean {
  const normalized = normalizeRegexOperand(operand);
  const regex = compileRegex(normalized.pattern, normalized.options);
  const candidates = Array.isArray(value) ? value : [value];
  return candidates.some(candidate => typeof candidate === 'string' && regex.test(candidate));
}

export class RegexOperator extends BaseOperator<
  unknown,
  string | RegExp | RegexOperatorOperand
> {
  readonly name = '$regex';
  readonly canApplyAt = 'index' as const;

  validate(queryValue: unknown): void {
    const normalized = normalizeRegexOperand(queryValue);
    compileRegex(normalized.pattern, normalized.options);
  }

  validateExpression(expression: Record<string, unknown>): void {
    validateRegexExpression(expression);
  }

  match(fieldValue: unknown, queryValue: unknown): boolean {
    return matchesRegex(fieldValue, queryValue);
  }

  indexPredicate(
    expression: Record<string, unknown>,
    queryValue: unknown,
  ): { predicate?: Record<string, unknown>; residual: boolean } {
    return {
      predicate: {
        [this.name]: queryValue,
        ...(expression.$options !== undefined ? { $options: expression.$options } : {}),
      },
      residual: false,
    };
  }

  idLookup(queryValue: unknown, expression?: Record<string, unknown>) {
    const normalized = normalizeRegexOperand({
      pattern: queryValue,
      options: expression?.$options,
    });
    compileRegex(normalized.pattern, normalized.options);
    return { kind: 'regex' as const, operand: normalized };
  }

  protected hasExactIndexEffect(
    context: OperatorIndexEffectContext,
  ): boolean {
    const selectedIndex = context.selectedIndex!;
    const finalField = selectedIndex.fields[selectedIndex.fields.length - 1];
    return selectedIndex.unique ||
      (
        selectedIndex.fields.length > 1 &&
        context.fieldKey === finalField
      );
  }
}

function normalizeRegexOperand(operand: unknown): RegexOperatorOperand {
  if (
    operand !== null &&
    typeof operand === 'object' &&
    !Array.isArray(operand) &&
    Object.prototype.hasOwnProperty.call(operand, 'pattern')
  ) {
    return operand as RegexOperatorOperand;
  }
  return { pattern: operand as string | RegExp };
}

function compileRegex(patternValue: unknown, optionsValue: unknown): RegExp {
  if (typeof patternValue !== 'string' && !isRegularExpression(patternValue)) {
    throw serverError('$regex has to be a string', 2);
  }
  if (optionsValue !== undefined && typeof optionsValue !== 'string') {
    throw serverError('$options has to be a string', 2);
  }

  const regexOptions = optionsValue ?? '';
  const expressionFlags = isRegularExpression(patternValue) ? patternValue.flags : '';
  for (const flag of `${expressionFlags}${regexOptions}`) {
    if (!supportedFlags.has(flag)) {
      throw serverError(`invalid flag in regex options: ${flag}`, 51108);
    }
  }

  const source = isRegularExpression(patternValue) ? patternValue.source : patternValue;
  const flags = `${expressionFlags}${regexOptions}`;
  const ignoreCase = flags.includes('i');
  const hasInlineCaseOption =
    source.includes('(?i)') || source.includes('(?-i)');
  const translated = translateInlineOptions(
    source,
    ignoreCase,
    flags.includes('x'),
    hasInlineCaseOption,
  );
  const nativeFlags = ['m', 's']
    .filter(flag => flags.includes(flag))
    .join('');
  const allFlags = `${nativeFlags}${ignoreCase && !hasInlineCaseOption ? 'i' : ''}`;

  try {
    return new RegExp(translated, allFlags);
  } catch {
    throw serverError('Regular expression is invalid', 51091);
  }
}

function translateInlineOptions(
  source: string,
  initialIgnoreCase: boolean,
  extended: boolean,
  translateCase: boolean,
): string {
  let result = '';
  let ignoreCase = initialIgnoreCase;
  let inCharacterClass = false;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];

    if (character === '\\' && index + 1 < source.length) {
      result += character + source[index + 1];
      index += 1;
      continue;
    }
    if (character === '[' && !inCharacterClass) {
      inCharacterClass = true;
      result += character;
      continue;
    }
    if (character === ']' && inCharacterClass) {
      inCharacterClass = false;
      result += character;
      continue;
    }
    if (!inCharacterClass && extended && character === '#') {
      while (index + 1 < source.length && source[index + 1] !== '\n') index += 1;
      continue;
    }
    if (!inCharacterClass && extended && /\s/.test(character)) {
      continue;
    }
    if (!inCharacterClass && source.startsWith('(?i)', index)) {
      ignoreCase = true;
      index += 3;
      continue;
    }
    if (!inCharacterClass && source.startsWith('(?-i)', index)) {
      ignoreCase = false;
      index += 4;
      continue;
    }
    if (translateCase && !inCharacterClass && ignoreCase && /[A-Za-z]/.test(character)) {
      result += `[${character.toLowerCase()}${character.toUpperCase()}]`;
      continue;
    }
    result += character;
  }

  return result;
}

function serverError(message: string, code: number): MongoServerError {
  const error = new MongoServerError(message);
  error.code = code;
  return error;
}
