import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SengoClient } from '../../../src/client/client';
import type { SengoCollection } from '../../../src/client/collection';
import { MongoServerError } from '../../../src/errors';
import { S3BucketSimulator } from '../../repository/s3/S3BucketSimulator';

type Pottery = {
  _id: string;
  name: string;
  glaze: string;
  pieces: number;
  maker: string;
  result?: unknown;
};

const pottery: Pottery[] = [
  {
    _id: 'bowl',
    name: 'Serving Bowl',
    glaze: 'celadon',
    pieces: 12,
    maker: 'River Studio',
  },
  {
    _id: 'vase',
    name: 'Tall Vase',
    glaze: 'matte',
    pieces: 4,
    maker: 'Hill Workshop',
  },
];

type ProjectionExpressionCase = {
  operator: string;
  expression: Record<string, unknown>;
  expected: unknown;
  unorderedValues?: unknown[];
};

const projectionExpressionCases: ProjectionExpressionCase[] = [
  { operator: '$eq', expression: { $eq: [1, 1] }, expected: true },
  { operator: '$ne', expression: { $ne: [1, 2] }, expected: true },
  { operator: '$gt', expression: { $gt: [2, 1] }, expected: true },
  { operator: '$gte', expression: { $gte: [2, 2] }, expected: true },
  { operator: '$lt', expression: { $lt: [1, 2] }, expected: true },
  { operator: '$lte', expression: { $lte: [2, 2] }, expected: true },
  { operator: '$cmp', expression: { $cmp: [2, 1] }, expected: 1 },
  { operator: '$and', expression: { $and: [true, true] }, expected: true },
  { operator: '$or', expression: { $or: [false, true] }, expected: true },
  { operator: '$not', expression: { $not: [false] }, expected: true },
  {
    operator: '$cond',
    expression: { $cond: { if: true, then: 'yes', else: 'no' } },
    expected: 'yes',
  },
  { operator: '$ifNull', expression: { $ifNull: [null, 'fallback'] }, expected: 'fallback' },
  {
    operator: '$switch',
    expression: {
      $switch: {
        branches: [{ case: false, then: 'no' }, { case: true, then: 'yes' }],
        default: 'fallback',
      },
    },
    expected: 'yes',
  },
  { operator: '$multiply', expression: { $multiply: [2, 3] }, expected: 6 },
  { operator: '$sum', expression: { $sum: [1, 2, 3] }, expected: 6 },
  { operator: '$add', expression: { $add: [1, 2, 3] }, expected: 6 },
  { operator: '$subtract', expression: { $subtract: [5, 2] }, expected: 3 },
  { operator: '$divide', expression: { $divide: [6, 3] }, expected: 2 },
  { operator: '$mod', expression: { $mod: [7, 3] }, expected: 1 },
  { operator: '$abs', expression: { $abs: -3 }, expected: 3 },
  { operator: '$ceil', expression: { $ceil: 1.2 }, expected: 2 },
  { operator: '$exp', expression: { $exp: 0 }, expected: 1 },
  { operator: '$floor', expression: { $floor: 1.8 }, expected: 1 },
  { operator: '$ln', expression: { $ln: 1 }, expected: 0 },
  { operator: '$log', expression: { $log: [8, 2] }, expected: 3 },
  { operator: '$log10', expression: { $log10: 100 }, expected: 2 },
  { operator: '$pow', expression: { $pow: [2, 3] }, expected: 8 },
  { operator: '$round', expression: { $round: 1.4 }, expected: 1 },
  { operator: '$sigmoid', expression: { $sigmoid: 0 }, expected: 0.5 },
  { operator: '$sqrt', expression: { $sqrt: 9 }, expected: 3 },
  { operator: '$trunc', expression: { $trunc: 1.8 }, expected: 1 },
  { operator: '$sin', expression: { $sin: 0 }, expected: 0 },
  { operator: '$cos', expression: { $cos: 0 }, expected: 1 },
  { operator: '$tan', expression: { $tan: 0 }, expected: 0 },
  { operator: '$asin', expression: { $asin: 0 }, expected: 0 },
  { operator: '$acos', expression: { $acos: 1 }, expected: 0 },
  { operator: '$atan', expression: { $atan: 0 }, expected: 0 },
  { operator: '$atan2', expression: { $atan2: [0, 1] }, expected: 0 },
  { operator: '$sinh', expression: { $sinh: 0 }, expected: 0 },
  { operator: '$cosh', expression: { $cosh: 0 }, expected: 1 },
  { operator: '$tanh', expression: { $tanh: 0 }, expected: 0 },
  { operator: '$asinh', expression: { $asinh: 0 }, expected: 0 },
  { operator: '$acosh', expression: { $acosh: 1 }, expected: 0 },
  { operator: '$atanh', expression: { $atanh: 0 }, expected: 0 },
  {
    operator: '$degreesToRadians',
    expression: { $degreesToRadians: 180 },
    expected: Math.PI,
  },
  {
    operator: '$radiansToDegrees',
    expression: { $radiansToDegrees: Math.PI },
    expected: 180,
  },
  { operator: '$concat', expression: { $concat: ['$name', ' pottery'] }, expected: 'Serving Bowl pottery' },
  { operator: '$indexOfCP', expression: { $indexOfCP: ['sengo', 'go'] }, expected: 3 },
  { operator: '$ltrim', expression: { $ltrim: { input: '--blue', chars: '-' } }, expected: 'blue' },
  {
    operator: '$replaceAll',
    expression: { $replaceAll: { input: 'one one', find: 'one', replacement: 'two' } },
    expected: 'two two',
  },
  { operator: '$rtrim', expression: { $rtrim: { input: 'blue--', chars: '-' } }, expected: 'blue' },
  { operator: '$strLenCP', expression: { $strLenCP: 'sengo' }, expected: 5 },
  { operator: '$substrCP', expression: { $substrCP: ['sengo', 1, 3] }, expected: 'eng' },
  { operator: '$toLower', expression: { $toLower: 'BLUE' }, expected: 'blue' },
  { operator: '$toString', expression: { $toString: 42 }, expected: '42' },
  { operator: '$toUpper', expression: { $toUpper: 'blue' }, expected: 'BLUE' },
  { operator: '$trim', expression: { $trim: { input: '--blue--', chars: '-' } }, expected: 'blue' },
  { operator: '$arrayElemAt', expression: { $arrayElemAt: [[10, 20], 1] }, expected: 20 },
  {
    operator: '$arrayToObject',
    expression: { $arrayToObject: [[{ k: 'color', v: 'blue' }]] },
    expected: { color: 'blue' },
  },
  { operator: '$concatArrays', expression: { $concatArrays: [[1], [2]] }, expected: [1, 2] },
  {
    operator: '$filter',
    expression: { $filter: { input: [1, 2, 3], as: 'n', cond: { $gt: ['$$n', 1] } } },
    expected: [2, 3],
  },
  { operator: '$first', expression: { $first: { $literal: [1, 2] } }, expected: 1 },
  { operator: '$firstN', expression: { $firstN: { input: [1, 2, 3], n: 2 } }, expected: [1, 2] },
  { operator: '$in', expression: { $in: [2, [1, 2]] }, expected: true },
  { operator: '$indexOfArray', expression: { $indexOfArray: [[1, 2, 3], 2] }, expected: 1 },
  { operator: '$isArray', expression: { $isArray: [[1, 2]] }, expected: true },
  { operator: '$last', expression: { $last: { $literal: [1, 2] } }, expected: 2 },
  { operator: '$lastN', expression: { $lastN: { input: [1, 2, 3], n: 2 } }, expected: [2, 3] },
  {
    operator: '$map',
    expression: { $map: { input: [1, 2], as: 'n', in: { $multiply: ['$$n', 2] } } },
    expected: [2, 4],
  },
  {
    operator: '$objectToArray',
    expression: { $objectToArray: { color: 'blue' } },
    expected: [{ k: 'color', v: 'blue' }],
  },
  { operator: '$range', expression: { $range: [0, 3] }, expected: [0, 1, 2] },
  {
    operator: '$reduce',
    expression: {
      $reduce: {
        input: [1, 2, 3],
        initialValue: 0,
        in: { $add: ['$$value', '$$this'] },
      },
    },
    expected: 6,
  },
  { operator: '$reverseArray', expression: { $reverseArray: [[1, 2]] }, expected: [2, 1] },
  { operator: '$size', expression: { $size: { $literal: [1, 2, 3] } }, expected: 3 },
  { operator: '$slice', expression: { $slice: [[1, 2, 3], 1, 1] }, expected: [2] },
  { operator: '$sortArray', expression: { $sortArray: { input: [3, 1, 2], sortBy: 1 } }, expected: [1, 2, 3] },
  {
    operator: '$toArray',
    expression: { $toArray: '[1,2]' },
    expected: [1, 2],
  },
  {
    operator: '$zip',
    expression: { $zip: { inputs: [[1, 2], ['a', 'b']] } },
    expected: [[1, 'a'], [2, 'b']],
  },
  {
    operator: '$let',
    expression: { $let: { vars: { amount: 2 }, in: { $add: ['$$amount', 1] } } },
    expected: 3,
  },
  { operator: '$literal', expression: { $literal: '$name' }, expected: '$name' },
  { operator: '$convert', expression: { $convert: { input: '42', to: 'int' } }, expected: 42 },
  {
    operator: '$createObjectId',
    expression: { $strLenCP: { $toString: { $createObjectId: {} } } },
    expected: 24,
  },
  {
    operator: '$mergeObjects',
    expression: { $mergeObjects: [{ a: 1 }, { b: 2 }] },
    expected: { a: 1, b: 2 },
  },
  {
    operator: '$setField',
    expression: { $setField: { field: 'b', input: { a: 1 }, value: 2 } },
    expected: { a: 1, b: 2 },
  },
  { operator: '$allElementsTrue', expression: { $allElementsTrue: [[true, true]] }, expected: true },
  { operator: '$anyElementTrue', expression: { $anyElementTrue: [[false, true]] }, expected: true },
  { operator: '$setDifference', expression: { $setDifference: [[1, 2], [2]] }, expected: [1] },
  { operator: '$setEquals', expression: { $setEquals: [[1, 2], [2, 1, 1]] }, expected: true },
  { operator: '$setIntersection', expression: { $setIntersection: [[1, 2], [2, 3]] }, expected: [2] },
  { operator: '$setIsSubset', expression: { $setIsSubset: [[1, 2], [1, 2, 3]] }, expected: true },
  {
    operator: '$setUnion',
    expression: { $setUnion: [[1, 2], [2, 3]] },
    expected: [1, 2, 3],
    unorderedValues: [1, 2, 3],
  },
  {
    operator: '$dateAdd',
    expression: { $dateAdd: { startDate: new Date('2020-01-02T03:04:05.006Z'), unit: 'day', amount: 1 } },
    expected: new Date('2020-01-03T03:04:05.006Z'),
  },
  {
    operator: '$dateDiff',
    expression: {
      $dateDiff: {
        startDate: new Date('2020-01-02T03:04:05.006Z'),
        endDate: new Date('2020-01-03T03:04:05.006Z'),
        unit: 'day',
      },
    },
    expected: 1,
  },
  {
    operator: '$dateSubtract',
    expression: { $dateSubtract: { startDate: new Date('2020-01-02T03:04:05.006Z'), unit: 'day', amount: 1 } },
    expected: new Date('2020-01-01T03:04:05.006Z'),
  },
  {
    operator: '$dateTrunc',
    expression: { $dateTrunc: { date: new Date('2020-01-02T03:04:05.006Z'), unit: 'month' } },
    expected: new Date('2020-01-01T00:00:00.000Z'),
  },
  {
    operator: '$dateFromParts',
    expression: { $dateFromParts: { year: 2020, month: 1, day: 2 } },
    expected: new Date('2020-01-02T00:00:00.000Z'),
  },
  {
    operator: '$dateFromString',
    expression: { $dateFromString: { dateString: '2020-01-02T03:04:05.006Z' } },
    expected: new Date('2020-01-02T03:04:05.006Z'),
  },
  {
    operator: '$dateToParts',
    expression: { $dateToParts: { date: new Date('2020-01-02T03:04:05.006Z'), timezone: 'UTC' } },
    expected: { year: 2020, month: 1, day: 2, hour: 3, minute: 4, second: 5, millisecond: 6 },
  },
  {
    operator: '$dateToString',
    expression: {
      $dateToString: {
        date: new Date('2020-01-02T03:04:05.006Z'),
        format: '%Y-%m-%d',
        timezone: 'UTC',
      },
    },
    expected: '2020-01-02',
  },
  {
    operator: '$toDate',
    expression: { $toDate: '2020-01-02T03:04:05.006Z' },
    expected: new Date('2020-01-02T03:04:05.006Z'),
  },
  { operator: '$year', expression: { $year: new Date('2020-01-02T03:04:05.006Z') }, expected: 2020 },
  { operator: '$month', expression: { $month: new Date('2020-01-02T03:04:05.006Z') }, expected: 1 },
  { operator: '$week', expression: { $week: new Date('2020-01-02T03:04:05.006Z') }, expected: 0 },
  { operator: '$dayOfMonth', expression: { $dayOfMonth: new Date('2020-01-02T03:04:05.006Z') }, expected: 2 },
  { operator: '$dayOfWeek', expression: { $dayOfWeek: new Date('2020-01-02T03:04:05.006Z') }, expected: 5 },
  { operator: '$dayOfYear', expression: { $dayOfYear: new Date('2020-01-02T03:04:05.006Z') }, expected: 2 },
  { operator: '$hour', expression: { $hour: new Date('2020-01-02T03:04:05.006Z') }, expected: 3 },
  { operator: '$minute', expression: { $minute: new Date('2020-01-02T03:04:05.006Z') }, expected: 4 },
  { operator: '$second', expression: { $second: new Date('2020-01-02T03:04:05.006Z') }, expected: 5 },
  { operator: '$millisecond', expression: { $millisecond: new Date('2020-01-02T03:04:05.006Z') }, expected: 6 },
  { operator: '$isoWeekYear', expression: { $isoWeekYear: new Date('2020-01-02T03:04:05.006Z') }, expected: 2020 },
  { operator: '$isoWeek', expression: { $isoWeek: new Date('2020-01-02T03:04:05.006Z') }, expected: 1 },
  { operator: '$isoDayOfWeek', expression: { $isoDayOfWeek: new Date('2020-01-02T03:04:05.006Z') }, expected: 4 },
  {
    operator: '$$ROOT',
    expression: { $concat: ['$$ROOT.name', ' pottery'] },
    expected: 'Serving Bowl pottery',
  },
];

describe('find field projections', () => {
  let client: SengoClient;
  let collection: SengoCollection<Pottery>;

  beforeEach(async () => {
    client = new SengoClient();
    const s3sim = new S3BucketSimulator();
    collection = client.db('s3').collection<Pottery>('projection-fields-pottery');
    s3sim.attach(collection);
    await collection.insertMany(pottery);
    s3sim.clearLogs();
  });

  afterEach(async () => {
    await client.close();
  });

  it('includes selected fields and includes _id by default', async () => {
    const found = await collection.find({}, {
      projection: { name: 1, glaze: 1 },
    }).toArray();

    expect(found).toEqual([
      { _id: 'bowl', name: 'Serving Bowl', glaze: 'celadon' },
      { _id: 'vase', name: 'Tall Vase', glaze: 'matte' },
    ]);
  });

  it('excludes selected fields while retaining other fields', async () => {
    const found = await collection.find({ _id: 'bowl' }, {
      projection: { maker: 0, _id: 0 },
    }).toArray();

    expect(found).toEqual([{
      name: 'Serving Bowl',
      glaze: 'celadon',
      pieces: 12,
    }]);
  });

  it('treats true and nonzero numeric projection values as inclusion', async () => {
    const booleanValue = await collection.find({ _id: 'vase' }, {
      projection: { name: true, _id: 0 },
    }).toArray();
    const numericValue = await collection.find({ _id: 'vase' }, {
      projection: { glaze: 2, _id: 0 },
    }).toArray();

    expect({ booleanValue, numericValue }).toEqual({
      booleanValue: [{ name: 'Tall Vase' }],
      numericValue: [{ glaze: 'matte' }],
    });
  });

  it('rejects mixing inclusion and exclusion projections', async () => {
    const operation = collection.find({}, {
      projection: { name: 1, pieces: 0 },
    }).toArray();

    await expect(operation).rejects.toMatchObject({
      name: MongoServerError.name,
      code: 31254,
    });
  });

  it.each(projectionExpressionCases)(
    'evaluates $operator in a projection expression',
    async ({ expression, expected, unorderedValues }) => {
      const found = await collection.find({ _id: 'bowl' }, {
        projection: { _id: 0, result: expression },
      }).toArray();

      if (unorderedValues) {
        expect(found[0]?.result).toHaveLength(unorderedValues.length);
        expect(found[0]?.result).toEqual(expect.arrayContaining(unorderedValues));
      } else {
        expect(found).toEqual([{ result: expected }]);
      }
    },
  );
});
