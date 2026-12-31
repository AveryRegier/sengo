import { describe, it, expect, beforeEach } from 'vitest';
import { SengoClient } from '../../src/client/client';
import { SengoCollection } from '../../src/client/collection';

type TestDoc = {
  name: string;
  age: number;
  email: string;
};

describe('SengoCollection listIndexes', () => {
  let client: SengoClient;
  let collection: SengoCollection<TestDoc>;

  beforeEach(async () => {
    client = new SengoClient();
    collection = client.db('memory').collection<TestDoc>('users');
  });

  it('should return _id index by default', async () => {
    const indexes = await collection.listIndexes();
    
    expect(indexes).toHaveLength(1);
    expect(indexes[0]).toEqual({
      v: 2,
      key: { _id: 1 },
      name: '_id_'
    });
  });

  it('should return all indexes including user-created ones', async () => {
    // Create some indexes
    await collection.createIndex({ name: 1 });
    await collection.createIndex({ age: -1 });
    
    const indexes = await collection.listIndexes();
    
    expect(indexes).toHaveLength(3);
    
    // Check _id index
    expect(indexes[0]).toEqual({
      v: 2,
      key: { _id: 1 },
      name: '_id_'
    });
    
    // Check name index
    const nameIndex = indexes.find(idx => idx.name === 'name_1');
    expect(nameIndex).toBeDefined();
    expect(nameIndex?.key).toEqual({ name: 1 });
    expect(nameIndex?.v).toBe(2);
    
    // Check age index
    const ageIndex = indexes.find(idx => idx.name === 'age_-1');
    expect(ageIndex).toBeDefined();
    expect(ageIndex?.key).toEqual({ age: -1 });
    expect(ageIndex?.v).toBe(2);
  });

  it('should return compound index correctly', async () => {
    await collection.createIndex([{ name: 1 }, { age: -1 }]);
    
    const indexes = await collection.listIndexes();
    
    expect(indexes).toHaveLength(2);
    
    const compoundIndex = indexes.find(idx => idx.name === 'name_1_age_-1');
    expect(compoundIndex).toBeDefined();
    expect(compoundIndex?.key).toEqual({ name: 1, age: -1 });
    expect(compoundIndex?.v).toBe(2);
  });

  it('includes stale-safe build statistics without updating them on writes', async () => {
    await collection.insertOne({ _id: 'a', name: 'A', age: 1, email: 'a@example.test' });
    await collection.insertOne({ _id: 'b', name: 'B', age: 2, email: 'b@example.test' });
    await collection.insertOne({ _id: 'c', age: 3, email: 'c@example.test' });
    await collection.createIndex({ name: 1 });

    const original = (await collection.listIndexes()).find(index => index.name === 'name_1');
    expect(original?.stats).toEqual(expect.objectContaining({
      version: 1,
      collectionDocumentCount: 3,
      indexedDocumentCount: 2,
      membershipCount: 2,
      entryCount: 2,
    }));
    expect(original?.stats?.totalEntryBytes).toBeGreaterThan(0);

    await collection.insertOne({ _id: 'd', name: 'D', age: 4, email: 'd@example.test' });

    expect((await collection.listIndexes()).find(index => index.name === 'name_1')?.stats)
      .toEqual(original?.stats);
  });

  it('includes unique for unique indexes but omits it for non-unique indexes', async () => {
    await collection.createIndex({ email: 1 }, { unique: true });
    await collection.createIndex({ name: 1 }, { unique: false });

    const indexes = await collection.listIndexes();
    expect(indexes.find(idx => idx.name === 'email_1')).toMatchObject({
      key: { email: 1 },
      unique: true,
    });
    expect(indexes.find(idx => idx.name === 'name_1')).not.toHaveProperty('unique');
  });

  it('should match MongoDB output format', async () => {
    await collection.createIndex({ email: 1 });
    
    const indexes = await collection.listIndexes();
    
    // Verify structure matches MongoDB format
    for (const index of indexes) {
      expect(index).toHaveProperty('v');
      expect(index).toHaveProperty('key');
      expect(index).toHaveProperty('name');
      expect(typeof index.v).toBe('number');
      expect(typeof index.key).toBe('object');
      expect(typeof index.name).toBe('string');
    }
  });

  it('exposes and updates collection-wide ID ordering configuration', async () => {
    expect(await collection.createIndex({ _id: 1 }, { idOrderingUnsafe: true })).toBe('_id_');
    expect(await collection.listIndexes()).toEqual([
      { v: 2, key: { _id: 1 }, name: '_id_', idOrderingUnsafe: true },
    ]);
    await collection.createIndex({ _id: 1 }, { idOrderingUnsafe: false });
    expect(await collection.listIndexes()).toEqual([
      { v: 2, key: { _id: 1 }, name: '_id_', idOrderingUnsafe: false },
    ]);
    await expect(collection.createIndex({ name: 1 }, { idOrderingUnsafe: true }))
      .rejects.toThrow('idOrderingUnsafe is only valid for the _id index');
    await expect(collection.dropIndex('_id_')).rejects.toThrow();
  });

  it('configures an existing compound index without losing uniqueness', async () => {
    await collection.createIndex({ name: 1, age: 1 }, { unique: true });
    await collection.createIndex({ name: 1, age: 1 }, { finalFieldUnsafe: true });
    expect((await collection.listIndexes()).find(index => index.name === 'name_1_age_1'))
      .toMatchObject({ unique: true, finalFieldUnsafe: true });
    await expect(collection.createIndex({ name: 1 }, { finalFieldUnsafe: true }))
      .rejects.toThrow('finalFieldUnsafe is only valid for compound indexes');
    await expect(collection.createIndex({ name: 1, age: 1 }, { unique: false, finalFieldUnsafe: false }))
      .rejects.toThrow('different uniqueness');
    await expect(collection.store.createIndex('name_1_age_1', [
      { field: 'name', order: 1 }, { field: 'age', order: -1 },
    ], { finalFieldUnsafe: false })).rejects.toThrow('different keys');
    expect((await collection.listIndexes()).find(index => index.name === 'name_1_age_1'))
      .toMatchObject({ unique: true, finalFieldUnsafe: true });
  });
});
