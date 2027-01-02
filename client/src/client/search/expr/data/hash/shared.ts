import { createHash } from 'node:crypto';
import { Binary } from 'bson';
import type { ExpressionContext, ExpressionOperator } from '../../expressionOperator';
import { expressionError } from '../../expressionOperator';
import { isRecord } from '../../array/operator';
import { hasOwn } from '../../compatibilityOperator';

export function createHashOperator(name: string, hexadecimal: boolean): ExpressionOperator {
  return {
    name,
    children(operand: unknown): unknown[] {
      return isRecord(operand) ? [operand.input, operand.algorithm] : [];
    },
    validate(operand: unknown): void {
      if (!isRecord(operand)) throw expressionError(9, `${name} requires an object`);
      for (const field of ['input', 'algorithm']) {
        if (!hasOwn(operand, field)) {
          throw expressionError(9, `Missing '${field}' parameter to ${name}`);
        }
      }
    },
    evaluate(operand: unknown, context: ExpressionContext): unknown {
      this.validate(operand);
      const args = operand as Record<string, unknown>;
      const input = context.evaluate(args.input);
      if (input == null) return null;
      const algorithm = context.evaluate(args.algorithm);
      if (algorithm !== 'md5' && algorithm !== 'sha256' && algorithm !== 'xxh64') {
        throw expressionError(10754002, `${name} supports only supported algorithms: md5, sha256, xxh64`);
      }
      const bytes = hashInput(input, name);
      const digest = algorithm === 'xxh64'
        ? xxh64(bytes)
        : createHash(algorithm).update(bytes).digest();
      if (hexadecimal) return Buffer.from(digest).toString('hex').toUpperCase();
      return new Binary(Buffer.from(digest));
    },
  };
}

function hashInput(value: unknown, name: string): Buffer {
  if (typeof value === 'string') return Buffer.from(value, 'utf8');
  if (value instanceof Binary) {
    return Buffer.from(value.buffer.subarray(0, value.position));
  }
  throw expressionError(10754000, `${name} input must be a valid UTF-8 string or binData`);
}

function xxh64(input: Buffer): Buffer {
  const mask = (1n << 64n) - 1n;
  const p1 = 0x9e3779b185ebca87n;
  const p2 = 0xc2b2ae3d27d4eb4fn;
  const p3 = 0x165667b19e3779f9n;
  const p4 = 0x85ebca77c2b2ae63n;
  const p5 = 0x27d4eb2f165667c5n;
  const rotate = (value: bigint, bits: bigint): bigint =>
    ((value << bits) | (value >> (64n - bits))) & mask;
  const round = (acc: bigint, value: bigint): bigint =>
    (rotate((acc + value * p2) & mask, 31n) * p1) & mask;
  let offset = 0;
  let hash: bigint;

  if (input.length >= 32) {
    let v1 = (p1 + p2) & mask;
    let v2 = p2;
    let v3 = 0n;
    let v4 = (-p1) & mask;
    const read64 = (at: number): bigint => input.readBigUInt64LE(at);
    while (offset <= input.length - 32) {
      v1 = round(v1, read64(offset)); offset += 8;
      v2 = round(v2, read64(offset)); offset += 8;
      v3 = round(v3, read64(offset)); offset += 8;
      v4 = round(v4, read64(offset)); offset += 8;
    }
    hash = (rotate(v1, 1n) + rotate(v2, 7n) + rotate(v3, 12n) + rotate(v4, 18n)) & mask;
    for (const value of [v1, v2, v3, v4]) {
      hash ^= round(0n, value);
      hash = (hash * p1 + p4) & mask;
    }
  } else {
    hash = p5;
  }

  hash = (hash + BigInt(input.length)) & mask;
  while (offset <= input.length - 8) {
    hash ^= round(0n, input.readBigUInt64LE(offset));
    hash = (rotate(hash, 27n) * p1 + p4) & mask;
    offset += 8;
  }
  if (offset <= input.length - 4) {
    hash ^= (BigInt(input.readUInt32LE(offset)) * p1) & mask;
    hash = (rotate(hash, 23n) * p2 + p3) & mask;
    offset += 4;
  }
  while (offset < input.length) {
    hash ^= (BigInt(input[offset]) * p5) & mask;
    hash = (rotate(hash, 11n) * p1) & mask;
    offset++;
  }
  hash ^= hash >> 33n;
  hash = (hash * p2) & mask;
  hash ^= hash >> 29n;
  hash = (hash * p3) & mask;
  hash ^= hash >> 32n;
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64BE(hash & mask);
  return bytes;
}
