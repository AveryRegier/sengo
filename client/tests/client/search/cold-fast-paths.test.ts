import { beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import type { SengoCollection } from '../../../src/client/collection';
import type { WithId } from '../../../src/types';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';

type Recipe = { name: string; cuisine: string };

const data = (id: string) => `GetObjectCommand cold-recipes/data/${id}.json`;
const listData = 'ListObjectsV2Command cold-recipes/data/';
const loadMetadata = [
  'ListObjectsV2Command cold-recipes/indices/',
  'GetObjectCommand cold-recipes/indices/cuisine_1.json',
  'GetObjectCommand cold-recipes/indices/name_1.json',
];

describe('cold S3 fast paths', () => {
  let simulator: S3BucketSimulator;
  let requests: string[];

  function openCollection(): SengoCollection<Recipe> {
    const collection = new SengoClient().db('s3')
      .collection<Recipe>('cold-recipes');
    (collection.store as any).s3 = {
      send: async (command: any) => {
        requests.push(
          `${command.constructor.name} ${command.input.Key ?? command.input.Prefix}`,
        );
        return simulator.handleCommand(command);
      },
    };
    return collection;
  }

  beforeEach(async () => {
    simulator = new S3BucketSimulator();
    requests = [];
    const seed = openCollection();
    await seed.insertMany([
      { _id: 'r1', name: 'Risotto', cuisine: 'Italian' },
      { _id: 'r2', name: 'Ramen', cuisine: 'Japanese' },
    ]);
    await seed.createIndex({ cuisine: 1 });
    await seed.createIndex({ name: 1 });
    requests = [];
  });

  const ids = (documents: WithId<Recipe>[]) =>
    documents.map(document => document._id);

  it('reads only the document for an unhinted exact _id lookup', async () => {
    const found = await openCollection().findOne({ _id: 'r2' });

    expect(found?.name).toBe('Ramen');
    expect(requests).toEqual([data('r2')]);
  });

  it('keeps residual filtering and key deduplication without metadata', async () => {
    const found = await openCollection()
      .find({ _id: { $in: ['r1', 'r1', 'r2'] }, cuisine: 'Italian' })
      .toArray();

    expect(ids(found)).toEqual(['r1']);
    expect(requests).toEqual([data('r1'), data('r2')]);
  });

  it.each([
    [1, ['r1', 'r2']],
    [-1, ['r2', 'r1']],
  ] as const)('lists only data for a forced natural scan (%i)', async (direction, expected) => {
    const found = await openCollection()
      .find({}, { hint: { $natural: direction } })
      .toArray();

    expect(ids(found)).toEqual(expected);
    expect(requests).toEqual([listData, ...expected.map(data)]);
  });

  it('scans instead of using direct _id lookup under a natural hint', async () => {
    const found = await openCollection()
      .find({ _id: 'r2' }, { hint: { $natural: 1 } })
      .toArray();

    expect(ids(found)).toEqual(['r2']);
    expect(requests).toEqual([listData, data('r1'), data('r2')]);
  });

  it('rejects a malformed natural hint without any request', async () => {
    await expect(
      openCollection()
        .find({ _id: 'r1' }, { hint: { $natural: 2 } as any })
        .toArray(),
    ).rejects.toThrow('Invalid hint specification');
    expect(requests).toEqual([]);
  });

  it('loads metadata for an _id-hinted lookup', async () => {
    await openCollection().findOne({ _id: 'r1' }, { hint: '_id_' });

    expect(requests).toEqual([...loadMetadata, data('r1')]);
  });

  it('still validates an unknown index hint on an exact _id lookup', async () => {
    await expect(
      openCollection().findOne({ _id: 'r1' }, { hint: 'missing_1' }),
    ).rejects.toThrow('Hint does not identify an existing index');
    expect(requests).toEqual(loadMetadata);
  });

  it('keeps fast paths free of metadata requests once warm', async () => {
    const collection = openCollection();
    await collection.findOne({ _id: 'r1' }, { hint: '_id_' });
    requests = [];

    await collection.findOne({ _id: 'r1' });
    await collection.find({}, { hint: { $natural: 1 } }).toArray();

    expect(requests).toEqual([data('r1'), listData, data('r1'), data('r2')]);
  });

  it('discovers indexes on a later query after a cold fast path', async () => {
    const collection = openCollection();
    await collection.findOne({ _id: 'r1' });
    requests = [];

    await collection.find({ cuisine: 'Japanese' }).toArray();

    expect(requests).toEqual([
      ...loadMetadata,
      'GetObjectCommand cold-recipes/indices/cuisine_1/Japanese.json',
      data('r2'),
    ]);
  });
});
