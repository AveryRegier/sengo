import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getLogger } from 'clox';
import { programmingError } from '../../../scripts/test-logger';

const probe = process.env.SENGO_LOGGER_PROBE;

describe('test logger guard', () => {
  it('recognizes programming errors in stacks, metadata, and causes', () => {
    expect(programmingError(new ReferenceError('missing is not defined'))).toContain('ReferenceError');
    expect(programmingError({ err: { stack: "TypeError: Cannot read properties of undefined (reading 'x')" } })).toContain('TypeError');
    expect(programmingError({ err: { name: 'ReferenceError', message: 'missing is not defined' } })).toContain('ReferenceError');
    expect(programmingError(new TypeError('missingMethod is not a function'))).toContain('TypeError');
    const wrapped = new Error('operation failed');
    Object.defineProperty(wrapped, 'cause', { value: new SyntaxError('Unexpected token export') });
    expect(programmingError(wrapped)).toContain('SyntaxError');
    expect(programmingError('error TS2304: Cannot find name x')).toContain('TS2304');
  });

  it('ignores expected operational and JSON input errors', () => {
    expect(programmingError(new Error('duplicate key'))).toBeUndefined();
    try {
      JSON.parse('{');
    } catch (error) {
      expect(programmingError(error)).toBeUndefined();
    }
    expect(programmingError({ name: 'SyntaxError', message: 'Unexpected end of input', stack: 'SyntaxError: Unexpected end of input\n    at JSON.parse' })).toBeUndefined();
    expect(programmingError({ message: 'undefined is a valid test value' })).toBeUndefined();
  });

  it.skipIf(Boolean(probe))('fails a test even when the logged error is caught', () => {
    const result = runProbe('fatal');
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('Logger recorded programming errors');
    expect(result.output).toContain("Cannot read properties of undefined");
  });

  it.skipIf(Boolean(probe))('suppresses normal logs by default and restores them in debug mode', () => {
    const quiet = runProbe('normal');
    expect(quiet.status).toBe(0);
    expect(quiet.output).not.toContain('logger-probe-output');

    const debug = runProbe('normal', true);
    expect(debug.status).toBe(0);
    expect(debug.output).toContain('logger-probe-output');

    const fatalDebug = runProbe('fatal', true);
    expect(fatalDebug.status).not.toBe(0);
    expect(fatalDebug.output).toContain('Logger recorded programming errors');
  }, 20000);

  it.runIf(probe === 'fatal')('probe: logs a caught programming error', () => {
    try {
      const missing = JSON.parse('{}').missing;
      missing.field;
    } catch (error) {
      getLogger().child({}).error(error);
    }
  });

  it.runIf(probe === 'normal')('probe: logs an expected error', () => {
    const logger = getLogger();
    logger.info('logger-probe-output');
    logger.error(new Error('expected operational error'));
  });
});

function runProbe(kind: string, debug = false) {
  const result = spawnSync(process.execPath, [
    require.resolve('vitest/vitest.mjs'),
    'run',
    'tests/testutils/logger-guard.test.ts',
    '-t', 'probe:',
    ...(debug ? ['--mode', 'debug'] : []),
  ], {
    cwd: path.resolve(__dirname, '../..'),
    env: { ...process.env, SENGO_LOGGER_PROBE: kind },
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  return { status: result.status, output: result.stdout + result.stderr };
}
