// Move this test inside the describe block below so it has access to `store`
import { describe, it, expect, beforeEach } from 'vitest';
import { MemoryCollectionStore } from '../../../src/repository/memory/memoryCollectionStore';

async function collectCandidates<T>(
  store: MemoryCollectionStore<T>,
  filter: Record<string, any>,
) {
  const source = await store.iterateCandidates(filter);
  const documents: any[] = [];
  try {
    for await (const document of source) documents.push(document);
  } finally {
    await source.cancel();
  }
  return documents;
}

describe('MemoryCollectionStore', () => {
  let store: MemoryCollectionStore<any>;
  const collection = 'test-collection';

  beforeEach(() => {
    store = new MemoryCollectionStore(collection);
  });

  it('can create and drop an index', async () => {
    // Create index
    await store.createIndex('foo_1', [{ field: 'foo', order: 1 }]);
    // Should be present
    expect(store.getIndex('foo_1')).toBeDefined();
    // Drop index
    await store.dropIndex('foo_1');
    // Should be gone
    expect(store.getIndex('foo_1')).toBeUndefined();
  });

  it('dropIndex is idempotent and does not throw if index does not exist', async () => {
    await expect(store.dropIndex('nonexistent')).resolves.toBeUndefined();
  });

  it('can insert and delete a document by _id', async () => {
    const doc = { _id: 'del1', foo: 123 };
    await store.replaceOne({ _id: doc._id }, doc);
    // Confirm present
    let found = await collectCandidates(store, { _id: doc._id });
    expect(found.length).toBe(1);
    // Delete
    await store.deleteOne(doc);
    // Should be gone
    found = await collectCandidates(store, { _id: doc._id });
    expect(found.length).toBe(0);
  });
});
