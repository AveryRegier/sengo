import { getLogger, type Logger } from 'clox';

const compilationError = /(?:Transform failed|Build failed|Failed to (?:compile|resolve|transform)|Cannot find (?:module|package)|Module not found|ERR_MODULE_NOT_FOUND|Cannot use import statement outside a module|error TS\d+:)/i;
const undefinedDereference = /(?:Cannot (?:read|set) propert(?:y|ies) of (?:undefined|null)|Cannot destructure property .* (?:undefined|null)|(?:undefined|null) is not an object|is not a (?:function|constructor))/i;

export function programmingError(value: unknown, seen = new WeakSet<object>()): string | undefined {
  if (typeof value === 'string') {
    if (/ReferenceError:/.test(value) || undefinedDereference.test(value) || compilationError.test(value) ||
        (/SyntaxError:/.test(value) && !/JSON\.parse|JSON input|JSON at position|JSON data/i.test(value))) {
      return value;
    }
    return undefined;
  }
  if (value === null || typeof value !== 'object' || seen.has(value)) return undefined;
  seen.add(value);
  if (value instanceof Error) {
    const text = value.stack || `${value.name}: ${value.message}`;
    if (value.name === 'ReferenceError' ||
        (value.name === 'SyntaxError' && !/JSON\.parse|JSON input|JSON at position|JSON data/i.test(text)) ||
        undefinedDereference.test(text) || compilationError.test(text)) return text;
    const cause = programmingError((value as Error & { cause?: unknown }).cause, seen);
    if (cause) return cause;
  }
  if ('stack' in value && typeof value.stack === 'string') {
    const stack = programmingError(value.stack, seen);
    if (stack) return stack;
  }
  const jsonParseError = 'name' in value && value.name === 'SyntaxError' &&
    'stack' in value && typeof value.stack === 'string' && /JSON\.parse/i.test(value.stack);
  if (!jsonParseError && 'name' in value && 'message' in value && typeof value.name === 'string' && typeof value.message === 'string') {
    const message = programmingError(`${value.name}: ${value.message}`, seen);
    if (message) return message;
  }
  for (const nested of Object.values(value)) {
    const found = programmingError(nested, seen);
    if (found) return found;
  }
  return undefined;
}

export function installTestLogger(showLogs: boolean): () => string[] {
  const prototype: Logger = Object.getPrototypeOf(getLogger());
  const errors: string[] = [];
  const originalError = prototype.error;
  if (!showLogs) {
    prototype.debug = () => {};
    prototype.info = () => {};
    prototype.warn = () => {};
  }
  prototype.error = function (this: Logger, ...args: unknown[]) {
    for (const arg of args) {
      const error = programmingError(arg);
      if (error) errors.push(error);
    }
    if (showLogs) Reflect.apply(originalError, this, args);
  };
  return () => errors.splice(0);
}
