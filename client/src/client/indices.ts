import { MongoInvalidArgumentError } from '../errors.js';
import { normalizeIndexKeys, type CollectionStore } from '../repository/index';
import type { IndexBuildStats } from '../repository/collectionIndex';
import type { CreateIndexOptions, IndexDefinition } from '../types';
import { serializeStoreWrite } from './write/write';

type IndexCollection<T> = {
  readonly store: CollectionStore<T>;
};

export type ListedIndex = {
  v: number;
  key: Record<string, number>;
  name: string;
  unique?: true;
  idOrderingUnsafe?: boolean;
  finalFieldUnsafe?: boolean;
  stats?: IndexBuildStats;
};

export class CollectionIndices<T> {
  constructor(private readonly collection: IndexCollection<T>) {}

  async createIndex(
    keys: IndexDefinition | IndexDefinition[],
    options?: CreateIndexOptions,
  ): Promise<string> {
    const { store } = this.collection;
    const normalizedKeys = normalizeIndexKeys(keys);
    if (options?.finalFieldUnsafe !== undefined) {
      if (typeof options.finalFieldUnsafe !== 'boolean') {
        throw new MongoInvalidArgumentError('finalFieldUnsafe must be a boolean');
      }
      if (normalizedKeys.length < 2) {
        throw new MongoInvalidArgumentError(
          'finalFieldUnsafe is only valid for compound indexes',
        );
      }
    }
    if (options?.idOrderingUnsafe !== undefined) {
      if (typeof options.idOrderingUnsafe !== 'boolean') {
        throw new MongoInvalidArgumentError('idOrderingUnsafe must be a boolean');
      }
      if (
        normalizedKeys.length !== 1 ||
        normalizedKeys[0].field !== '_id' ||
        normalizedKeys[0].order !== 1
      ) {
        throw new MongoInvalidArgumentError(
          'idOrderingUnsafe is only valid for the _id index',
        );
      }
      if (options.unique !== undefined) {
        throw new MongoInvalidArgumentError(
          'unique cannot be configured on the _id index',
        );
      }
      return serializeStoreWrite(store, async () => {
        await store.setIdOrderingUnsafe(options.idOrderingUnsafe!);
        return '_id_';
      });
    }

    const fields = normalizedKeys
      .map(({ field, order }) => `${field}_${order}`)
      .join('_');
    return serializeStoreWrite(store, async () => {
      await store.createIndex(fields || 'default_index', normalizedKeys, options);
      return fields || 'default_index';
    });
  }

  async listIndexes(): Promise<ListedIndex[]> {
    const indexes: ListedIndex[] = [];
    const idOrderingUnsafe = await this.collection.store.getIdOrderingUnsafe();

    indexes.push({
      v: 2,
      key: { _id: 1 },
      name: '_id_',
      ...(idOrderingUnsafe !== undefined ? { idOrderingUnsafe } : {}),
    });

    for (const [name, index] of await this.collection.store.getIndexes()) {
      const key: Record<string, number> = {};
      for (const { field, order } of index.keys) {
        key[field] = order as number;
      }
      indexes.push({
        v: 2,
        key,
        name,
        ...(index.unique ? { unique: true as const } : {}),
        ...(index.finalFieldUnsafe !== undefined
          ? { finalFieldUnsafe: index.finalFieldUnsafe }
          : {}),
        ...(index.stats !== undefined ? { stats: index.stats } : {}),
      });
    }

    return indexes;
  }
}
