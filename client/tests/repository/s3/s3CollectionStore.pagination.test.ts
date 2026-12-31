import { describe, expect, it } from 'vitest';
import { ListObjectsV2Command } from '@aws-sdk/client-s3';
import { S3CollectionStore } from '../../../src/repository/s3/s3CollectionStore';
import { S3BucketSimulator } from './S3BucketSimulator';

function setup(pageSize: number) {
  const simulator = new S3BucketSimulator();
  const store = new S3CollectionStore<{ value: string }>('items', 'bucket');
  const requests: { prefix?: string; token?: string; delimiter?: string }[] = [];
  (store as any).s3 = {
    send: async (command: any) => {
      if (!(command instanceof ListObjectsV2Command)) return simulator.handleCommand(command);
      const { Prefix: prefix, ContinuationToken: token, Delimiter: delimiter } = command.input;
      requests.push({ prefix, token, delimiter });
      const keys = simulator.listObjects(prefix).sort();
      const offset = token ? Number(token) : 0;
      const contents = keys.slice(offset, offset + pageSize).map(Key => ({ Key }));
      const next = offset + pageSize;
      return {
        Contents: contents,
        IsTruncated: next < keys.length,
        NextContinuationToken: next < keys.length ? String(next) : undefined,
      };
    },
  };
  return { simulator, store, requests };
}

async function collectCandidates<T>(
  store: S3CollectionStore<T>,
  filter: Record<string, any>,
  options?: any,
) {
  const source = await store.iterateCandidates(filter, options);
  const documents: any[] = [];
  try {
    for await (const document of source) documents.push(document);
  } finally {
    await source.cancel();
  }
  return documents;
}

describe('S3 collection listing pagination', () => {
  it('streams collection candidates without collecting all keys', async () => {
    const { simulator, store, requests } = setup(1);
    for (const id of ['a', 'b']) {
      simulator.putObject(`items/data/${id}.json`, JSON.stringify({
        _id: id,
        value: 'target',
      }));
    }
    const candidates = await store.iterateCandidates({}, { limit: 1 });

    await expect(candidates[Symbol.asyncIterator]().next()).resolves.toMatchObject({
      done: false,
      value: { _id: 'a' },
    });
    expect(requests.filter(request => request.prefix === 'items/data/'))
      .toHaveLength(1);
    await candidates.cancel();
  });

  it('streams indexed IDs without loading documents beyond the limit', async () => {
    const { simulator, store } = setup(10);
    for (const id of ['a', 'b', 'c']) {
      simulator.putObject(`items/data/${id}.json`, JSON.stringify({
        _id: id,
        category: 'target',
      }));
    }
    await store.createIndex('category_1', [{ field: 'category', order: 1 }]);
    simulator.clearLogs();
    const candidates = await store.iterateCandidates(
      { category: 'target' },
      { limit: 1 },
    );

    await expect(candidates[Symbol.asyncIterator]().next()).resolves.toMatchObject({
      done: false,
      value: { _id: 'a' },
    });
    const dataGets = simulator.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'));
    expect(dataGets).toHaveLength(1);
    await candidates.cancel();
  });

  it('does not fetch another index entry after the candidate limit is met', async () => {
    const { simulator, store } = setup(10);
    for (const [id, status] of [
      ['a', 'active'],
      ['b', 'active'],
      ['c', 'pending'],
    ] as const) {
      simulator.putObject(`items/data/${id}.json`, JSON.stringify({
        _id: id,
        status,
      }));
    }
    await store.createIndex('status_1', [{ field: 'status', order: 1 }]);
    simulator.clearLogs();
    const candidates = await store.iterateCandidates(
      { status: { $in: ['active', 'pending'] } },
      { limit: 1 },
    );

    await candidates[Symbol.asyncIterator]().next();
    await candidates.cancel();

    const indexGets = simulator.getLogs().filter(log =>
      (log.command === 'getObject' || log.command === 'headObject') &&
      log.key.includes('/indices/status_1/'));
    expect(indexGets).toHaveLength(1);
  });

  it('streams single-key $in entries in requested sort order', async () => {
    const { simulator, store } = setup(10);
    for (const [id, status] of [
      ['low', 'alpha'],
      ['middle', 'middle'],
      ['high', 'zulu'],
    ] as const) {
      simulator.putObject(`items/data/${id}.json`, JSON.stringify({
        _id: id,
        status,
      }));
    }
    await store.createIndex('status_1', [{ field: 'status', order: 1 }]);
    simulator.clearLogs();

    const candidates = await store.iterateCandidates(
      { status: { $in: ['zulu', 'middle', 'alpha'] } },
      { sort: { status: 1 }, limit: 1 },
    );

    await expect(candidates[Symbol.asyncIterator]().next()).resolves.toMatchObject({
      done: false,
      value: { _id: 'low', status: 'alpha' },
    });
    await candidates.cancel();

    const indexAccesses = simulator.getLogs().filter(log =>
      (log.command === 'getObject' || log.command === 'headObject') &&
      log.key.includes('/indices/status_1/'));
    const dataAccesses = simulator.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/'));
    expect(indexAccesses).toHaveLength(1);
    expect(indexAccesses[0].key).toContain('/alpha.json');
    expect(dataAccesses).toHaveLength(1);

    simulator.clearLogs();
    const descending = await store.iterateCandidates(
      { status: { $in: ['middle', 'alpha', 'zulu'] } },
      { sort: { status: -1 }, limit: 1 },
    );

    await expect(descending[Symbol.asyncIterator]().next()).resolves.toMatchObject({
      done: false,
      value: { _id: 'high', status: 'zulu' },
    });
    await descending.cancel();
    expect(simulator.getLogs().filter(log =>
      (log.command === 'getObject' || log.command === 'headObject') &&
      log.key.includes('/indices/status_1/')
    )).toHaveLength(1);
    expect(simulator.getLogs().filter(log =>
      log.command === 'getObject' && log.key.includes('/data/')
    )).toHaveLength(1);
  });

  it('stops paginated key loading when a scan limit is satisfied', async () => {
    const { simulator, store, requests } = setup(1);
    for (const id of ['a', 'b', 'c']) {
      simulator.putObject(`items/data/${id}.json`, JSON.stringify({
        _id: id,
        value: 'target',
      }));
    }

    const docs = await collectCandidates(store, {}, { limit: 1 });

    expect(docs).toHaveLength(1);
    expect(requests.filter(request => request.prefix === 'items/data/'))
      .toHaveLength(1);
  });

  it('continues paging until enough filtered documents satisfy a limit', async () => {
    const { simulator, store, requests } = setup(1);
    simulator.putObject('items/data/a.json', JSON.stringify({
      _id: 'a',
      value: 'skip',
    }));
    simulator.putObject('items/data/b.json', JSON.stringify({
      _id: 'b',
      value: 'target',
    }));
    simulator.putObject('items/data/c.json', JSON.stringify({
      _id: 'c',
      value: 'target',
    }));

    const docs = await collectCandidates(store, { value: 'target' }, { limit: 1 });

    expect(docs).toMatchObject([{ _id: 'b' }]);
    expect(requests.filter(request => request.prefix === 'items/data/'))
      .toHaveLength(2);
  });

  it('preserves S3 key order across pages', async () => {
    const { simulator, store } = setup(2);
    for (const id of ['c', 'a', 'b', 'd']) {
      simulator.putObject(`items/data/${id}.json`, JSON.stringify({ _id: id }));
    }
    const iterator = (store as any).iterateObjectKeys('items/data/');
    const keys: string[] = [];

    for await (const key of iterator) keys.push(key);

    expect(keys).toEqual([
      'items/data/a.json',
      'items/data/b.json',
      'items/data/c.json',
      'items/data/d.json',
    ]);
  });

  it('does not request another page after key iteration is cancelled', async () => {
    const { store } = setup(1);
    (store as any).s3.send = (() => {
      let requests = 0;
      let signal: AbortSignal | undefined;
      return async (command: any, options?: { abortSignal?: AbortSignal }) => {
        if (!(command instanceof ListObjectsV2Command)) {
          throw new Error('unexpected command');
        }
        requests++;
        signal = options?.abortSignal;
        return {
          Contents: [{ Key: `items/data/${requests}.json` }],
          IsTruncated: true,
          NextContinuationToken: String(requests),
        };
      };
    })();
    const iterator = (store as any).iterateObjectKeys('items/data/');

    await expect(iterator.next()).resolves.toEqual({
      done: false,
      value: 'items/data/1.json',
    });
    await iterator.cancel('limit reached');

    expect((iterator as any).abortController.signal.aborted).toBe(true);
    await expect(iterator.next()).resolves.toEqual({
      done: true,
      value: undefined,
    });
  });

  it('aborts and drains an active listing request during cancellation', async () => {
    const { store } = setup(1);
    let requestStarted!: () => void;
    const started = new Promise<void>(resolve => {
      requestStarted = resolve;
    });
    (store as any).s3.send = async (
      command: any,
      options?: { abortSignal?: AbortSignal },
    ) => {
      if (!(command instanceof ListObjectsV2Command)) {
        throw new Error('unexpected command');
      }
      requestStarted();
      return new Promise((_resolve, reject) => {
        options?.abortSignal?.addEventListener('abort', () => {
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        });
      });
    };
    const iterator = (store as any).iterateObjectKeys('items/data/');
    const next = iterator.next();
    await started;

    await iterator.cancel('limit reached');

    await expect(next).resolves.toEqual({ done: true, value: undefined });
  });

  it('enumerates more than 1000 documents in a collection scan', async () => {
    const { simulator, store, requests } = setup(1000);
    for (let i = 0; i < 1001; i++) {
      const id = String(i).padStart(4, '0');
      simulator.putObject(`items/data/${id}.json`, JSON.stringify({ _id: id, value: 'x' }));
    }
    const docs = await collectCandidates(store, {});
    expect(docs).toHaveLength(1001);
    expect(requests.filter(request => request.prefix === 'items/data/').map(request => request.token))
      .toEqual([undefined, '1000']);
  });

  it('builds an index using documents from every page', async () => {
    const { simulator, store } = setup(2);
    for (const id of ['a', 'b', 'c']) {
      simulator.putObject(`items/data/${id}.json`, JSON.stringify({ _id: id, value: id }));
    }
    await store.createIndex('value_1', [{ field: 'value', order: 1 }]);
    expect(JSON.parse(simulator.getFile('items/indices/value_1/c.json')!)).toEqual(['c']);
    expect(await collectCandidates(store, { value: 'c' })).toMatchObject([{ _id: 'c' }]);
  });

  it('loads index metadata from every page', async () => {
    const { simulator, store, requests } = setup(2);
    for (const name of ['a_1', 'b_1', 'c_1']) {
      simulator.putObject(`items/indices/${name}.json`, JSON.stringify({ name, keys: [{ field: name[0], order: 1 }] }));
    }
    expect([...await store.getIndexes()].map(([name]) => name)).toEqual(['a_1', 'b_1', 'c_1']);
    expect(requests.filter(request => request.prefix === 'items/indices/').map(request => request.token))
      .toEqual([undefined, '2']);
  });

  it('collects all entry pages before deleting a dropped index', async () => {
    const { simulator, store, requests } = setup(2);
    simulator.putObject('items/indices/value_1.json', JSON.stringify({
      name: 'value_1', keys: [{ field: 'value', order: 1 }],
    }));
    for (const id of ['a', 'b', 'c']) simulator.putObject(`items/indices/value_1/${id}.json`, '[]');
    await store.dropIndex('value_1');
    expect(simulator.listObjects('items/indices/value_1/')).toEqual([]);
    expect(requests.filter(request => request.prefix === 'items/indices/value_1/').map(request => request.token))
      .toEqual([undefined, '2']);
  });

  it('rejects a truncated page without a continuation token', async () => {
    const { store } = setup(2);
    (store as any).s3.send = async (command: any) => {
      if (command instanceof ListObjectsV2Command) return { Contents: [], IsTruncated: true };
      throw new Error('unexpected command');
    };
    await expect(collectCandidates(store, {})).rejects.toThrow(/continuation token/i);
  });

  it('rejects a repeated continuation token instead of looping forever', async () => {
    const { store } = setup(2);
    (store as any).s3.send = async () => ({
      Contents: [], IsTruncated: true, NextContinuationToken: 'same',
    });
    await expect(store.getIndexes()).rejects.toThrow(/continuation token/i);
  });

  it('rejects a listing entry without a key', async () => {
    const { store } = setup(2);
    (store as any).s3.send = async () => ({ Contents: [{}], IsTruncated: false });
    await expect(store.getIndexes()).rejects.toThrow(/without a key/i);
  });

  it('propagates failure on a later page rather than returning a partial scan', async () => {
    const { store, simulator } = setup(2);
    (store as any).s3.send = async (command: any) => {
      if (!(command instanceof ListObjectsV2Command)) {
        return simulator.handleCommand(command);
      }
      if (command.input.Prefix === 'items/indices/') return { Contents: [], IsTruncated: false };
      if (!command.input.ContinuationToken) return { Contents: [{ Key: 'items/data/a.json' }], IsTruncated: true, NextContinuationToken: 'next' };
      throw new Error('listing failed');
    };
    await expect(collectCandidates(store, {})).rejects.toThrow('listing failed');
  });

  it('does not treat a bucket disappearing on a later page as an empty collection', async () => {
    const { store } = setup(2);
    (store as any).s3.send = async (command: any) => {
      if (command.input.Prefix === 'items/indices/') return { Contents: [], IsTruncated: false };
      if (!command.input.ContinuationToken) return { Contents: [], IsTruncated: true, NextContinuationToken: 'next' };
      throw Object.assign(new Error('missing bucket'), { name: 'NoSuchBucket' });
    };
    await expect(collectCandidates(store, {})).rejects.toThrow(/disappeared during a paginated listing/i);
  });

  it('does not delete index metadata if listing later entry pages fails', async () => {
    const { simulator, store } = setup(2);
    simulator.putObject('items/indices/value_1.json', JSON.stringify({
      name: 'value_1', keys: [{ field: 'value', order: 1 }],
    }));
    const send = (store as any).s3.send;
    (store as any).s3.send = async (command: any) => {
      if (command instanceof ListObjectsV2Command && command.input.Prefix === 'items/indices/value_1/') {
        if (!command.input.ContinuationToken) return { Contents: [], IsTruncated: true, NextContinuationToken: 'next' };
        throw new Error('listing failed');
      }
      return send(command);
    };
    await expect(store.dropIndex('value_1')).rejects.toThrow('listing failed');
    expect(simulator.getFile('items/indices/value_1.json')).toBeDefined();
  });
});
