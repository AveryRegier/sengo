import { ObjectId } from 'bson';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';

describe('insertOne ID types', () => {
  it('infers inserted IDs from the collection schema', async () => {
    const db = new SengoClient().db('memory');
    const generated = db.collection<{ name: string }>('generated');
    const named = db.collection<{ _id: string; name: string }>('named');
    const numbered = db.collection<{ _id: number; name: string }>('numbered');
    const optional = db.collection<{ _id?: string; name: string }>('optional');
    const mixed = db.collection<{ _id?: string | ObjectId; name: string }>('mixed');

    const generatedResult = await generated.insertOne({ name: 'A' });
    const namedResult = await named.insertOne({ _id: 'recipe', name: 'B' });
    const numberedResult = await numbered.insertOne({ _id: 42, name: 'C' });
    const optionalResult = await optional.insertOne({ _id: 'optional', name: 'D' });
    const mixedResult = await mixed.insertOne({ name: 'mixed' });
    const explained = await named.insertOne(
      { _id: 'explained', name: 'E' },
      { explain: 'executionStats' },
    );

    expectTypeOf(generatedResult.insertedId).toEqualTypeOf<ObjectId>();
    expectTypeOf(namedResult.insertedId).toEqualTypeOf<string>();
    expectTypeOf(numberedResult.insertedId).toEqualTypeOf<number>();
    expectTypeOf(optionalResult.insertedId).toEqualTypeOf<string>();
    expectTypeOf(mixedResult.insertedId).toEqualTypeOf<string | ObjectId>();
    expectTypeOf(explained.result!.insertedId).toEqualTypeOf<string>();
    expect(generatedResult.insertedId).toBeInstanceOf(ObjectId);
    expect(namedResult.insertedId).toBe('recipe');
    expect(numberedResult.insertedId).toBe(42);
    expect(mixedResult.insertedId).toBeInstanceOf(ObjectId);
    expect(explained.result?.insertedId).toBe('explained');

    if (false) {
      // @ts-expect-error a required schema ID cannot be omitted
      await named.insertOne({ name: 'missing' });
      // @ts-expect-error explicit IDs must match the schema
      await named.insertOne({ _id: 1, name: 'wrong' });
      // @ts-expect-error schemas without an ID default to ObjectId
      await generated.insertOne({ _id: 'wrong', name: 'wrong' });
    }
  });
});
