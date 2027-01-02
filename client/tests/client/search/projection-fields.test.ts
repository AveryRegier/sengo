import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Binary, Long, ObjectId } from 'bson';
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
  { operator: '$bottom', expression: { $bottom: { input: [72, 91, 88, 95, 61], sortBy: 1 } }, expected: 95 },
  { operator: '$top', expression: { $top: { input: [72, 91, 88, 95, 61], sortBy: 1 } }, expected: 61 },
  { operator: '$median', expression: { $median: { input: [72, 91, 88, 95, 61], method: 'approximate' } }, expected: 88 },
  { operator: '$percentile', expression: { $percentile: { input: [72, 91, 88, 95, 61], p: [1, 0, 0.5], method: 'approximate' } }, expected: [95, 61, 88] },
  { operator: '$avg mixed', expression: { $avg: { $literal: [2, 'x', null, 8] } }, expected: 5 },
  { operator: '$avg empty', expression: { $avg: { $literal: [] } }, expected: null },
  { operator: '$avg missing', expression: { $avg: '$missing' }, expected: null },
  { operator: '$max mixed', expression: { $max: { $literal: [null, 2, 8] } }, expected: 8 },
  { operator: '$max empty', expression: { $max: { $literal: [] } }, expected: null },
  { operator: '$min mixed', expression: { $min: { $literal: [null, 2, 8] } }, expected: 2 },
  { operator: '$min empty', expression: { $min: { $literal: [] } }, expected: null },
  { operator: '$maxN mixed', expression: { $maxN: { input: { $literal: [null, 2, 'x', 8, 8] }, n: 9 } }, expected: ['x', 8, 8, 2] },
  { operator: '$minN mixed', expression: { $minN: { input: { $literal: [null, 2, 'x', 8, 8] }, n: 9 } }, expected: [2, 8, 8, 'x'] },
  { operator: '$stdDevPop single', expression: { $stdDevPop: { $literal: [4] } }, expected: 0 },
  { operator: '$stdDevPop mixed', expression: { $stdDevPop: { $literal: [2, 'x', null, 8] } }, expected: 3 },
  { operator: '$stdDevPop empty', expression: { $stdDevPop: { $literal: [] } }, expected: null },
  { operator: '$stdDevSamp single', expression: { $stdDevSamp: { $literal: [4] } }, expected: null },
  { operator: '$stdDevSamp empty', expression: { $stdDevSamp: { $literal: [] } }, expected: null },
  { operator: '$median mixed', expression: { $median: { input: [2, 'x', null, 8], method: 'approximate' } }, expected: 2 },
  { operator: '$median empty', expression: { $median: { input: [], method: 'approximate' } }, expected: null },
  { operator: '$percentile empty', expression: { $percentile: { input: [], p: [0.5], method: 'approximate' } }, expected: [null] },
  { operator: '$indexOfBytes unicode', expression: { $indexOfBytes: ['café time', 'time'] }, expected: 6 },
  { operator: '$regexFind unicode', expression: { $regexFind: { input: 'éx line', regex: '(line)(z)?' } }, expected: { match: 'line', idx: 3, captures: ['line', null] } },
  { operator: '$regexFindAll unicode', expression: { $regexFindAll: { input: 'é line line', regex: 'line' } }, expected: [{ match: 'line', idx: 2, captures: [] }, { match: 'line', idx: 7, captures: [] }] },
  { operator: '$regexMatch options', expression: { $regexMatch: { input: 'BLUE', regex: '^blue$', options: 'i' } }, expected: true },
  { operator: '$replaceOne regex', expression: { $replaceOne: { input: 'ab12ab34', find: /[0-9]+/, replacement: 'X' } }, expected: 'abXab34' },
  { operator: '$split regex', expression: { $split: ['a--b-c', /(-+)/] }, expected: ['a', '--', 'b', '-', 'c'] },
  { operator: '$bottomN descending', expression: { $bottomN: { input: [72, 91, 88, 95, 61], sortBy: -1, n: 2 } }, expected: [72, 61] },
  { operator: '$topN descending', expression: { $topN: { input: [72, 91, 88, 95, 61], sortBy: -1, n: 2 } }, expected: [95, 91] },
  { operator: '$bottomN duplicates', expression: { $bottomN: { input: [3, null, 3, 1], sortBy: 1, n: 3 } }, expected: [1, 3, 3] },
  { operator: '$topN nulls', expression: { $topN: { input: [3, null, 3, 1], sortBy: 1, n: 3 } }, expected: [null, 1, 3] },
  { operator: '$bottomN empty', expression: { $bottomN: { input: [], sortBy: 1, n: 2 } }, expected: [] },
  { operator: '$topN empty', expression: { $topN: { input: [], sortBy: 1, n: 2 } }, expected: [] },
  { operator: '$bottomN zero', expression: { $bottomN: { input: [72, 91, 88, 95, 61], sortBy: 1, n: 0 } }, expected: [] },
  { operator: '$topN zero', expression: { $topN: { input: [72, 91, 88, 95, 61], sortBy: 1, n: 0 } }, expected: [] },
  { operator: '$bottom object sort', expression: { $bottom: { input: [{ k: 2, t: 1 }, { k: 1, t: 8 }, { k: 2, t: 3 }], sortBy: { k: 1, t: 1 } } }, expected: { k: 2, t: 3 } },
  { operator: '$top object sort', expression: { $top: { input: [{ k: 2, t: 1 }, { k: 1, t: 8 }, { k: 2, t: 3 }], sortBy: { k: 1, t: 1 } } }, expected: { k: 1, t: 8 } },
  { operator: '$strLenBytes unicode', expression: { $strLenBytes: 'é😀x' }, expected: 7 },
  { operator: '$strLenBytes empty', expression: { $strLenBytes: '' }, expected: 0 },
  { operator: '$strcasecmp less', expression: { $strcasecmp: ['apple', 'BERRY'] }, expected: -1 },
  { operator: '$strcasecmp greater', expression: { $strcasecmp: ['Z', 'a'] }, expected: 1 },
  { operator: '$strcasecmp equal', expression: { $strcasecmp: ['ApPlE', 'apple'] }, expected: 0 },
  { operator: '$substr negative length', expression: { $substr: ['kitten', 2, -1] }, expected: 'tten' },
  { operator: '$substr null', expression: { $substr: [null, 0, 2] }, expected: '' },
  { operator: '$substrBytes unicode', expression: { $substrBytes: ['café time', 3, 2] }, expected: 'é' },
  { operator: '$substrBytes out of bounds', expression: { $substrBytes: ['café', 99, 2] }, expected: '' },
  { operator: '$substrBytes null', expression: { $substrBytes: [null, 0, 2] }, expected: '' },
  { operator: '$tsIncrement null', expression: { $tsIncrement: null }, expected: null },
  { operator: '$tsSecond missing', expression: { $tsSecond: '$missing' }, expected: null },
  { operator: '$subtype null', expression: { $subtype: null }, expected: null },
  { operator: '$subtype missing', expression: { $subtype: '$missing' }, expected: null },
  { operator: '$isNumber string', expression: { $isNumber: '12' }, expected: false },
  { operator: '$isNumber null', expression: { $isNumber: null }, expected: false },
  { operator: '$isNumber missing', expression: { $isNumber: '$missing' }, expected: false },
  { operator: '$isNumber array', expression: { $isNumber: { $literal: [1, 2] } }, expected: false },
  { operator: '$type missing', expression: { $type: '$missing' }, expected: 'missing' },
  { operator: '$type null', expression: { $type: null }, expected: 'null' },
  { operator: '$type array', expression: { $type: { $literal: [1, 2] } }, expected: 'array' },
  { operator: '$type object', expression: { $type: { $literal: { x: 2 } } }, expected: 'object' },
  { operator: '$getField dotted name', expression: { $getField: { field: 'a.b', input: { $literal: { 'a.b': 8, a: { b: 9 } } } } }, expected: 8 },
  { operator: '$getField dollar name', expression: { $getField: { field: { $literal: '$fee' }, input: { $literal: { '$fee': 4 } } } }, expected: 4 },
  { operator: '$getField null input', expression: { $getField: { field: 'a', input: null } }, expected: null },
  ...([
    [0, false], [-2, true], [false, false], [true, true], ['', true], ['false', true],
    [{ $literal: [] }, true], [{ $literal: {} }, true], [null, null], ['$missing', null],
  ] as const).map(([input, expected]) => ({ operator: `$toBool ${JSON.stringify(input)}`, expression: { $toBool: input }, expected })),
  ...([
    [false, 0], [true, 1], ['-5.5', -5.5], ['2.5e2', 250],
    ['7.08263e-317', 7.08263e-317], [null, null], ['$missing', null],
  ] as const).map(([input, expected]) => ({ operator: `$toDouble ${JSON.stringify(input)}`, expression: { $toDouble: input }, expected })),
  ...([
    [false, 0], [true, 1], [2.75, 2], [-1.25, -1], ['-42', -42],
    [-2147483648, -2147483648], [2147483647, 2147483647], [null, null], ['$missing', null],
  ] as const).map(([input, expected]) => ({ operator: `$toInt ${JSON.stringify(input)}`, expression: { $toInt: input }, expected })),
  ...([
    ['{}', {}], ['{"x":1,"x":3}', { x: 3 }],
    ['{"a":[1,null],"b":{"c":true}}', { a: [1, null], b: { c: true } }],
    ['{"v":{"$oid":"64b8f12a8a3f123456789abc"}}', { v: { $oid: '64b8f12a8a3f123456789abc' } }],
    [null, null], ['$missing', null],
  ] as const).map(([input, expected]) => ({ operator: `$toObject ${JSON.stringify(input)}`, expression: { $toObject: input }, expected })),
  ...([
    ['64b8f12a8a3f123456789abc', new ObjectId('64b8f12a8a3f123456789abc')],
    ['64B8F12A8A3F123456789ABC', new ObjectId('64b8f12a8a3f123456789abc')],
    [null, null], ['$missing', null],
  ] as const).map(([input, expected]) => ({ operator: `$toObjectId ${JSON.stringify(input)}`, expression: { $toObjectId: input }, expected })),
  { operator: '$toUUID bytes', expression: { $toUUID: '00112233-4455-6677-8899-aabbccddeeff' }, expected: new Binary(Buffer.from('00112233445566778899aabbccddeeff', 'hex'), 4) },
  { operator: '$toUUID null', expression: { $toUUID: null }, expected: null },
  { operator: '$toUUID missing', expression: { $toUUID: '$missing' }, expected: null },
  { operator: '$toHashedIndexKey literal', expression: { $toHashedIndexKey: 'Serving Bowl' }, expected: Long.fromString('-8566878483124405133') },
  { operator: '$toHashedIndexKey null', expression: { $toHashedIndexKey: null }, expected: Long.fromString('2338878944348059895') },
  { operator: '$toHashedIndexKey missing', expression: { $toHashedIndexKey: '$missing' }, expected: Long.fromString('2338878944348059895') },
  ...([
    ['md5', '', 'D41D8CD98F00B204E9800998ECF8427E'],
    ['md5', 'café', '07117FE4A1EBD544965DC19573183DA2'],
    ['md5', new Binary(Buffer.from([1, 2, 3])), '5289DF737DF57326FCDD22597AFB1FAC'],
    ['sha256', '', 'E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855'],
    ['sha256', 'café', '850F7DC43910FF890F8879C0ED26FE697C93A067AD93A7D50F466A7028A9BF4E'],
    ['sha256', new Binary(Buffer.from([1, 2, 3])), '039058C6F2C0CB492C533B0A4D14EF77CC0F78ABCCCED5287D84A1A2011CFB81'],
    ['xxh64', '', 'EF46DB3751D8E999'],
    ['xxh64', 'café', '9A40A9B974D85A6A'],
    ['xxh64', new Binary(Buffer.from([1, 2, 3])), '743E13EE0C4EE5A5'],
  ] as const).flatMap(([algorithm, input, hex]) => [
    { operator: `$hash ${algorithm} ${JSON.stringify(input)}`, expression: { $hash: { input, algorithm } }, expected: new Binary(Buffer.from(hex, 'hex')) },
    { operator: `$hexHash ${algorithm} ${JSON.stringify(input)}`, expression: { $hexHash: { input, algorithm } }, expected: hex },
  ]),
  ...(['$hash', '$hexHash'] as const).flatMap(operator => [null, '$missing'].map(input => ({
    operator: `${operator} ${input}`, expression: { [operator]: { input, algorithm: 'sha256' } }, expected: null,
  }))),
  { operator: '$similarityCosine identical', expression: { $similarityCosine: [[1, 0], [1, 0]] }, expected: 1 },
  { operator: '$similarityCosine opposite', expression: { $similarityCosine: [[1, 0], [-1, 0]] }, expected: -1 },
  { operator: '$similarityCosine perpendicular', expression: { $similarityCosine: [[1, 0], [0, 1]] }, expected: 0 },
  { operator: '$similarityCosine zero', expression: { $similarityCosine: [[0, 0], [1, 0]] }, expected: 0 },
  { operator: '$similarityCosine score opposite', expression: { $similarityCosine: { vectors: [[1, 0], [-1, 0]], score: true } }, expected: 0 },
  { operator: '$similarityCosine score perpendicular', expression: { $similarityCosine: { vectors: [[1, 0], [0, 1]], score: true } }, expected: 0.5 },
  { operator: '$similarityDotProduct raw', expression: { $similarityDotProduct: [[1, 2, 3], [1, 0, 1]] }, expected: 4 },
  { operator: '$similarityDotProduct score', expression: { $similarityDotProduct: { vectors: [[1, 2, 3], [1, 0, 1]], score: true } }, expected: 2.5 },
  { operator: '$similarityDotProduct empty', expression: { $similarityDotProduct: [[], []] }, expected: 0 },
  { operator: '$similarityDotProduct booleans', expression: { $similarityDotProduct: [[true, false], [2, 3]] }, expected: 2 },
  { operator: '$similarityEuclidean raw', expression: { $similarityEuclidean: [[0, 0], [3, 4]] }, expected: 5 },
  { operator: '$similarityEuclidean score', expression: { $similarityEuclidean: { vectors: [[0, 0], [3, 4]], score: true } }, expected: 1 / 6 },
  { operator: '$similarityEuclidean identical', expression: { $similarityEuclidean: [[1, 2], [1, 2]] }, expected: 0 },
  ...(['$similarityCosine', '$similarityDotProduct', '$similarityEuclidean'] as const).flatMap(operator => [
    { operator: `${operator} null`, expression: { [operator]: [null, [1, 2]] }, expected: null },
    { operator: `${operator} missing`, expression: { [operator]: ['$missing', [1, 2]] }, expected: null },
  ]),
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

  it('projects a random number in [0, 1)', async () => {
    const found = await collection.find({ _id: 'bowl' }, {
      projection: { _id: 0, result: { $rand: {} } },
    }).toArray();
    const value = found[0]?.result;
    expect(typeof value).toBe('number');
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThan(1);
  });

  it.each<[Record<string, unknown>, number, string]>([
    [{ $maxN: { input: 5, n: 2 } }, 5788200, 'Input must be an array'],
    [{ $minN: { input: 5, n: 2 } }, 5788200, 'Input must be an array'],
    [{ $strLenBytes: null }, 34473, 'requires a string'],
    [{ $strLenBytes: 4 }, 34473, 'requires a string'],
    [{ $substr: ['kitten', -1, 2] }, 50752, 'non-negative'],
    [{ $substrBytes: ['café', 4, 1] }, 28656, 'UTF-8 continuation'],
    [{ $substrBytes: ['café', 0, 4] }, 28657, 'middle of a UTF-8'],
    [{ $tsIncrement: 'text' }, 5687302, 'must be a timestamp'],
    [{ $tsSecond: 7 }, 5687301, 'must be a timestamp'],
    [{ $subtype: 'text' }, 10389300, 'does not have a subtype'],
    [{ $rand: null }, 10065, 'expected an object'],
    [{ $rand: 1 }, 10065, 'expected an object'],
    [{ $rand: { x: 1 } }, 3040501, 'does not currently accept arguments'],
    [{ $toDouble: '2.5C' }, 241, 'Failed to parse number'],
    [{ $toDouble: '0x12' }, 241, 'Illegal hexadecimal'],
    [{ $toDouble: { $literal: {} } }, 241, 'Unsupported conversion'],
    [{ $toInt: '2.5' }, 241, 'Failed to parse number'],
    [{ $toInt: 2147483648 }, 241, 'overflow'],
    [{ $toInt: -2147483649 }, 241, 'overflow'],
    [{ $toInt: { $literal: [] } }, 241, 'Unsupported conversion'],
    [{ $toObject: '[]' }, 241, "expected type 'object'"],
    [{ $toObject: '{"x":1,}' }, 241, 'valid JSON'],
    [{ $toObject: '123' }, 241, 'valid JSON'],
    [{ $toObject: 5 }, 241, 'Unsupported conversion'],
    [{ $toObjectId: '123' }, 241, 'Invalid string length'],
    [{ $toObjectId: '64b8f12a8a3f123456789abz' }, 241, 'Invalid character'],
    [{ $toUUID: '00112233' }, 241, 'Invalid UUID string'],
    ...(['$similarityCosine', '$similarityDotProduct', '$similarityEuclidean'] as const).flatMap<[Record<string, unknown>, number, string]>(operator => [
      [{ [operator]: [[1, 2], [1]] }, 10413202, 'must be the same size'],
      [{ [operator]: [[1, 'x'], [1, 2]] }, 10413203, 'must be numeric or boolean'],
      [{ [operator]: ['x', [1, 2]] }, 10413200, 'must be arrays or binData vectors'],
      [{ [operator]: [[1, 2]] }, 10413209, 'requires exactly two vectors'],
      [{ [operator]: { vectors: [[1], [1]], score: 'yes' } }, 10413206, 'score must be a boolean'],
    ]),
    ...(['$hash', '$hexHash'] as const).flatMap<[Record<string, unknown>, number, string]>(operator => [
      [{ [operator]: { input: 5, algorithm: 'sha256' } }, 10754000, 'valid UTF-8 string or binData'],
      [{ [operator]: { input: 'x', algorithm: 'bad' } }, 10754002, 'only supported algorithms'],
      [{ [operator]: { input: 'x' } }, 9, "Missing 'algorithm'"],
      [{ [operator]: { algorithm: 'sha256' } }, 9, "Missing 'input'"],
    ]),
  ])('rejects invalid projection expression %j', async (expression, code, message) => {
    const operation = collection.find({ _id: 'bowl' }, {
      projection: { _id: 0, result: expression },
    }).toArray();
    await expect(operation).rejects.toBeInstanceOf(MongoServerError);
    await expect(operation).rejects.toMatchObject({ code, message: expect.stringContaining(message) });
  });
});
