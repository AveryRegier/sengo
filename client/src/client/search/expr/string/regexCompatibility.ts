import { expressionError } from '../expressionOperator';

export function createRegex(pattern: unknown, options: unknown, name: string): RegExp {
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

export function regexMatches(input: string, regex: RegExp): {
  match: string;
  idx: number;
  captures: (string | null)[];
}[] {
  const global = new RegExp(regex.source, uniqueFlags(`${regex.flags}g`));
  const matches: RegExpMatchArray[] = [];
  for (const match of input.matchAll(global)) matches.push(match);
  return matches.map(match => ({
    match: match[0],
    idx: Array.from(input.slice(0, match.index ?? 0)).length,
    captures: match.slice(1).map(value => value ?? null),
  }));
}

export function uniqueFlags(flags: string): string {
  return [...new Set(flags)].join('');
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function validateRegexOperand(
  operand: unknown,
  name: string,
  requiredFields: readonly string[],
): void {
  if (!isRecord(operand)) {
    throw expressionError(16020, `Expression ${name} requires an object`);
  }
  for (const field of requiredFields) {
    if (!(field in operand)) {
      throw expressionError(9, `Missing '${field}' parameter to ${name}`);
    }
  }
}
