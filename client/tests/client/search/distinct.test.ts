import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import type { SengoCollection } from '../../../src/client/collection';
import { MongoServerError } from '../../../src/errors';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';

type Recipe = {
  _id: string;
  cuisine?: string | number | null;
  course: string;
  tags?: string[] | string | null;
  profile?: { difficulty?: string } | null;
  batches: Array<{ style?: string; note?: string }>;
  matrix: unknown;
  nullable?: unknown;
};

function normalized(values: unknown[]): string[] {
  return values.map(value => JSON.stringify(value) ?? 'undefined').sort();
}

describe('SengoCollection distinct', () => {
  let client: SengoClient;
  let collection: SengoCollection<Recipe>;
  let s3sim: S3BucketSimulator;

  beforeEach(async () => {
    client = new SengoClient();
    s3sim = new S3BucketSimulator();
    collection = client.db('s3').collection<Recipe>('recipes');
    (collection.store as any).s3 = {
      send: s3sim.handleCommand.bind(s3sim),
    };

    await collection.insertMany([
      {
        _id: 'r1',
        cuisine: 'Italian',
        course: 'dinner',
        tags: ['fresh', 'quick', 'fresh'],
        profile: { difficulty: 'easy' },
        batches: [{ style: 'rustic' }, { style: 'modern' }],
        matrix: [1, [1], 2, [3, 4]],
        nullable: null,
      },
      {
        _id: 'r2',
        cuisine: 'Italian',
        course: 'lunch',
        tags: ['quick', 'cheap'],
        profile: { difficulty: 'medium' },
        batches: [{ style: 'modern' }],
        matrix: [[1], 3],
        nullable: 'set',
      },
      {
        _id: 'r3',
        cuisine: 'French',
        course: 'dinner',
        tags: 'fresh',
        profile: { difficulty: 'easy' },
        batches: [],
        matrix: [],
        nullable: null,
      },
      {
        _id: 'r4',
        course: 'snack',
        tags: [],
        batches: [],
        matrix: [4],
      },
      {
        _id: 'r5',
        cuisine: null,
        course: 'dinner',
        profile: null,
        batches: [{ note: 'none' }],
        matrix: null,
        nullable: 0,
      },
      {
        _id: 'r6',
        cuisine: 7,
        course: 'dinner',
        tags: null,
        profile: {},
        batches: [{ style: 'rustic' }],
        matrix: true,
        nullable: false,
      },
    ]);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('returns unique scalar values and retains null while omitting missing fields', async () => {
    const values = await collection.distinct('cuisine');

    expect(normalized(values)).toEqual(normalized(['Italian', 'French', null, 7]));
  });

  it('returns distinct values only from documents matching the filter', async () => {
    const values = await collection.distinct('cuisine', { course: 'lunch' });

    expect(values).toEqual(['Italian']);
  });

  it('returns an empty array when the filter matches no documents', async () => {
    const values = await collection.distinct('cuisine', { course: 'breakfast' });

    expect(values).toEqual([]);
  });

  it('flattens one array level and preserves nested arrays as distinct values', async () => {
    const tags = await collection.distinct('tags');
    const matrix = await collection.distinct('matrix');

    expect(normalized(tags)).toEqual(normalized(['fresh', 'quick', 'cheap', null]));
    expect(normalized(matrix)).toEqual(
      normalized([1, [1], 2, [3, 4], 3, 4, null, true]),
    );
  });

  it('finds dotted values in embedded documents and arrays of documents', async () => {
    const difficulties = await collection.distinct('profile.difficulty' as keyof Recipe);
    const styles = await collection.distinct('batches.style' as keyof Recipe);

    expect(normalized(difficulties)).toEqual(normalized(['easy', 'medium']));
    expect(normalized(styles)).toEqual(normalized(['rustic', 'modern']));
  });

  it('distinguishes falsy values from missing values', async () => {
    const values = await collection.distinct('nullable');

    expect(normalized(values)).toEqual(normalized([null, 'set', 0, false]));
  });

  it.each([
    ['', 40352],
    ['a..b', 15998],
    ['.batches', 15998],
  ])('rejects invalid field path %j', async (field, code) => {
    const operation = collection.distinct(field as keyof Recipe);

    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code });
  });

  it('uses an indexed equality lookup without loading documents', async () => {
    await collection.createIndex({ course: 1 });
    s3sim.clearLogs();

    const values = await collection.distinct('course', { course: 'dinner' });

    expect(values).toEqual(['dinner']);
    expect(s3sim.getDocumentAccessLog()).toHaveLength(0);
    expect(s3sim.getIndexAccessLogDetailed().filter(entry => entry.command === 'getObject'))
      .toContainEqual(expect.objectContaining({
        key: expect.stringContaining('/indices/course_1/dinner.json'),
      }));
  });

  it('loads only indexed candidates for a residual filter', async () => {
    await collection.createIndex({ course: 1 });
    s3sim.clearLogs();

    const values = await collection.distinct('cuisine', {
      course: 'dinner',
      nullable: { $in: [null, 0] },
    });

    expect(normalized(values)).toEqual(normalized(['Italian', 'French', null]));
    expect(s3sim.getDocumentAccessLog()).toHaveLength(4);
  });
});
