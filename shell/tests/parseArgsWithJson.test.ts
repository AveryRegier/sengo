import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SengoShell } from '../dist/index.js';
import { parseArgsWithJson } from '../dist/parser.js';
import { getLogger } from 'clox';

describe('SengoShell.parseArgsWithJson', () => {
  let shell: any;
  beforeEach(() => {
    shell = new SengoShell();
  });
  afterEach(() => {
    shell.rl.close();
  });

  it('parses a single JSON argument', () => {
    const input = ['{"foo":1}'];
    expect(parseArgsWithJson(input)).toEqual([{ foo: 1 }]);
  });

  it('parses two JSON arguments separated by space', () => {
    const input = ['{"foo":1}', '{"bar":2}'];
    expect(parseArgsWithJson(input)).toEqual([{ foo: 1 }, { bar: 2 }]);
  });

  it('parses two JSON arguments split by spaces', () => {
    const input = ['{"foo":', '1}', '{"bar":', '2}'];
    expect(parseArgsWithJson(input)).toEqual([{ foo: 1 }, { bar: 2 }]);
  });

  it('parses mixed non-JSON and JSON arguments', () => {
    const input = ['find', '{"foo":1}'];
    expect(parseArgsWithJson(input)).toEqual(['find', { foo: 1 }]);
  });

  it('returns [] and logs error for invalid JSON', () => {
    const input = ['{"foo":1', '{"bar":2}'];
    const spy = vi.spyOn(Object.getPrototypeOf(getLogger()), 'error');
    expect(parseArgsWithJson(input)).toEqual([]);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
