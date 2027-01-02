import { resolveFieldPath } from '../../../util/fieldPath';
import type { BaseOperator } from './predicate/operator';
import type {
  ExpressionOperator,
} from './expressionOperator';
import { expressionError } from './expressionOperator';
import { addExpressionOperator } from './arithmetic/add';
import { subtractExpressionOperator } from './arithmetic/subtract';
import { divideExpressionOperator } from './arithmetic/divide';
import { modExpressionOperator } from './arithmetic/mod';
import { absExpressionOperator } from './arithmetic/abs';
import { sumExpressionOperator } from './arithmetic/sum';
import { multiplyExpressionOperator } from './arithmetic/multiply';
import { ComparisonExpressionOperator } from './predicate/comparison/operator';
import { condExpressionOperator } from './conditional/cond';
import { ifNullExpressionOperator } from './conditional/ifNull';
import { switchExpressionOperator } from './conditional/switch';
import { concatExpressionOperator } from './string/concat';
import { indexOfCpExpressionOperator } from './string/indexOfCP';
import { ltrimExpressionOperator } from './string/ltrim';
import { replaceAllExpressionOperator } from './string/replaceAll';
import { rtrimExpressionOperator } from './string/rtrim';
import { strLenCpExpressionOperator } from './string/strLenCP';
import { substrCpExpressionOperator } from './string/substrCP';
import { toLowerExpressionOperator } from './string/toLower';
import { toStringExpressionOperator } from './string/toString';
import { toUpperExpressionOperator } from './string/toUpper';
import { trimExpressionOperator } from './string/trim';
import { arrayElemAtExpressionOperator } from './array/arrayElemAt';
import { arrayToObjectExpressionOperator } from './array/arrayToObject';
import { concatArraysExpressionOperator } from './array/concatArrays';
import { filterExpressionOperator } from './array/filter';
import { firstExpressionOperator } from './array/first';
import { firstNExpressionOperator } from './array/firstN';
import { inExpressionOperator } from './array/in';
import { indexOfArrayExpressionOperator } from './array/indexOfArray';
import { isArrayExpressionOperator } from './array/isArray';
import { lastExpressionOperator } from './array/last';
import { lastNExpressionOperator } from './array/lastN';
import { mapExpressionOperator } from './array/map';
import { objectToArrayExpressionOperator } from './array/objectToArray';
import { rangeExpressionOperator } from './array/range';
import { reduceExpressionOperator } from './array/reduce';
import { reverseArrayExpressionOperator } from './array/reverseArray';
import { sizeExpressionOperator } from './array/size';
import { sliceExpressionOperator } from './array/slice';
import { sortArrayExpressionOperator } from './array/sortArray';
import { toArrayExpressionOperator } from './array/toArray';
import { zipExpressionOperator } from './array/zip';
import { letExpressionOperator } from './conditional/let';
import { literalExpressionOperator } from './conditional/literal';
import { convertExpressionOperator } from './string/convert';
import { cmpExpressionOperator } from './predicate/comparison/cmp';
import { createObjectIdExpressionOperator } from './data/createObjectId';
import { mergeObjectsExpressionOperator } from './object/mergeObjects';
import { setFieldExpressionOperator } from './object/setField';
import { unsetFieldExpressionOperator } from './object/unsetField';
import { dateAddExpressionOperator } from './date/dateAdd';
import { dateSubtractExpressionOperator } from './date/dateSubtract';
import { dateDiffExpressionOperator } from './date/dateDiff';
import { dateTruncExpressionOperator } from './date/dateTrunc';
import { dateFromPartsExpressionOperator } from './date/dateFromParts';
import { dateFromStringExpressionOperator } from './date/dateFromString';
import { dateToStringExpressionOperator } from './date/dateToString';
import { toDateExpressionOperator } from './date/toDate';
import { dateToPartsExpressionOperator } from './date/dateToParts';
import { yearExpressionOperator } from './date/year';
import { monthExpressionOperator } from './date/month';
import { weekExpressionOperator } from './date/week';
import { dayOfMonthExpressionOperator } from './date/dayOfMonth';
import { dayOfWeekExpressionOperator } from './date/dayOfWeek';
import { dayOfYearExpressionOperator } from './date/dayOfYear';
import { hourExpressionOperator } from './date/hour';
import { minuteExpressionOperator } from './date/minute';
import { secondExpressionOperator } from './date/second';
import { millisecondExpressionOperator } from './date/millisecond';
import { isoWeekYearExpressionOperator } from './date/isoWeekYear';
import { isoWeekExpressionOperator } from './date/isoWeek';
import { isoDayOfWeekExpressionOperator } from './date/isoDayOfWeek';
import { andExpressionOperator } from './logical/and';
import { notExpressionOperator } from './logical/not';
import { orExpressionOperator } from './logical/or';
import { ceilExpressionOperator } from './arithmetic/ceil';
import { expExpressionOperator } from './arithmetic/exp';
import { floorExpressionOperator } from './arithmetic/floor';
import { lnExpressionOperator } from './arithmetic/ln';
import { log10ExpressionOperator } from './arithmetic/log10';
import { sqrtExpressionOperator } from './arithmetic/sqrt';
import { powExpressionOperator } from './arithmetic/pow';
import { logExpressionOperator } from './arithmetic/log';
import { roundExpressionOperator } from './arithmetic/round';
import { truncExpressionOperator } from './arithmetic/trunc';
import { sigmoidExpressionOperator } from './arithmetic/sigmoid';
import { acosExpressionOperator } from './math/acos';
import { asinExpressionOperator } from './math/asin';
import { atanExpressionOperator } from './math/atan';
import { sinExpressionOperator } from './math/sin';
import { cosExpressionOperator } from './math/cos';
import { tanExpressionOperator } from './math/tan';
import { sinhExpressionOperator } from './math/sinh';
import { coshExpressionOperator } from './math/cosh';
import { tanhExpressionOperator } from './math/tanh';
import { asinhExpressionOperator } from './math/asinh';
import { acoshExpressionOperator } from './math/acosh';
import { atanhExpressionOperator } from './math/atanh';
import { atan2ExpressionOperator } from './math/atan2';
import { degreesToRadiansExpressionOperator } from './math/degreesToRadians';
import { radiansToDegreesExpressionOperator } from './math/radiansToDegrees';
import { allElementsTrueExpressionOperator } from './set/allElementsTrue';
import { anyElementTrueExpressionOperator } from './set/anyElementTrue';
import { setDifferenceExpressionOperator } from './set/setDifference';
import { setEqualsExpressionOperator } from './set/setEquals';
import { setIntersectionExpressionOperator } from './set/setIntersection';
import { setIsSubsetExpressionOperator } from './set/setIsSubset';
import { setUnionExpressionOperator } from './set/setUnion';
import { indexOfBytesExpressionOperator } from './string/indexOfBytes';
import { strLenBytesExpressionOperator } from './string/strLenBytes';
import { substrBytesExpressionOperator } from './string/substrBytes';
import { strcasecmpExpressionOperator } from './string/strcasecmp';
import { substrExpressionOperator } from './string/substr';
import { regexFindExpressionOperator } from './string/regexFind';
import { regexFindAllExpressionOperator } from './string/regexFindAll';
import { regexMatchExpressionOperator } from './string/regexMatch';
import { replaceOneExpressionOperator } from './string/replaceOne';
import { splitExpressionOperator } from './string/split';
import { toBoolExpressionOperator } from './data/toBool';
import { toDoubleExpressionOperator } from './data/toDouble';
import { toIntExpressionOperator } from './data/toInt';
import { toObjectExpressionOperator } from './data/toObject';
import { toObjectIdExpressionOperator } from './data/toObjectId';
import { toUUIDExpressionOperator } from './data/toUUID';
import { typeExpressionOperator } from './data/type';
import { isNumberExpressionOperator } from './data/isNumber';
import { subtypeExpressionOperator } from './data/subtype';
import { timestampSecondExpressionOperator } from './date/tsSecond';
import { timestampIncrementExpressionOperator } from './date/tsIncrement';
import { getFieldExpressionOperator } from './object/getField';
import { randExpressionOperator } from './math/rand';
import { hashExpressionOperator } from './data/hash';
import { hexHashExpressionOperator } from './data/hexHash';
import { avgExpressionOperator } from './array/avg';
import { minExpressionOperator } from './array/min';
import { maxExpressionOperator } from './array/max';
import { stdDevPopExpressionOperator } from './array/stdDevPop';
import { stdDevSampExpressionOperator } from './array/stdDevSamp';
import { medianExpressionOperator } from './array/median';
import { percentileExpressionOperator } from './array/percentile';
import { minNExpressionOperator } from './array/minN';
import { maxNExpressionOperator } from './array/maxN';
import { topExpressionOperator } from './array/top';
import { bottomExpressionOperator } from './array/bottom';
import { topNExpressionOperator } from './array/topN';
import { bottomNExpressionOperator } from './array/bottomN';
import { similarityCosineExpressionOperator } from './math/similarityCosine';
import { similarityDotProductExpressionOperator } from './math/similarityDotProduct';
import { similarityEuclideanExpressionOperator } from './math/similarityEuclidean';

const REMOVE_VARIABLE = Symbol('REMOVE');

export class QueryExpressionEvaluator {
  private static readonly comparisonNames = new Set([
    '$eq',
    '$gt',
    '$gte',
    '$lt',
    '$lte',
    '$ne',
  ]);

  private readonly specialOperators: Record<string, ExpressionOperator> = {
    $cond: condExpressionOperator,
    $ifNull: ifNullExpressionOperator,
    $switch: switchExpressionOperator,
    $let: letExpressionOperator,
    $literal: literalExpressionOperator,
    $multiply: multiplyExpressionOperator,
    $add: addExpressionOperator,
    $subtract: subtractExpressionOperator,
    $divide: divideExpressionOperator,
    $mod: modExpressionOperator,
    $abs: absExpressionOperator,
    $sum: sumExpressionOperator,
    $concat: concatExpressionOperator,
    $indexOfCP: indexOfCpExpressionOperator,
    $ltrim: ltrimExpressionOperator,
    $replaceAll: replaceAllExpressionOperator,
    $rtrim: rtrimExpressionOperator,
    $strLenCP: strLenCpExpressionOperator,
    $substrCP: substrCpExpressionOperator,
    $toLower: toLowerExpressionOperator,
    $toString: toStringExpressionOperator,
    $toUpper: toUpperExpressionOperator,
    $trim: trimExpressionOperator,
    $convert: convertExpressionOperator,
    $arrayElemAt: arrayElemAtExpressionOperator,
    $arrayToObject: arrayToObjectExpressionOperator,
    $concatArrays: concatArraysExpressionOperator,
    $filter: filterExpressionOperator,
    $first: firstExpressionOperator,
    $firstN: firstNExpressionOperator,
    $in: inExpressionOperator,
    $indexOfArray: indexOfArrayExpressionOperator,
    $isArray: isArrayExpressionOperator,
    $last: lastExpressionOperator,
    $lastN: lastNExpressionOperator,
    $map: mapExpressionOperator,
    $objectToArray: objectToArrayExpressionOperator,
    $range: rangeExpressionOperator,
    $reduce: reduceExpressionOperator,
    $reverseArray: reverseArrayExpressionOperator,
    $size: sizeExpressionOperator,
    $slice: sliceExpressionOperator,
    $sortArray: sortArrayExpressionOperator,
    $toArray: toArrayExpressionOperator,
    $zip: zipExpressionOperator,
    $cmp: cmpExpressionOperator,
    $createObjectId: createObjectIdExpressionOperator,
    $mergeObjects: mergeObjectsExpressionOperator,
    $setField: setFieldExpressionOperator,
    $unsetField: unsetFieldExpressionOperator,
    $dateAdd: dateAddExpressionOperator,
    $dateSubtract: dateSubtractExpressionOperator,
    $dateDiff: dateDiffExpressionOperator,
    $dateTrunc: dateTruncExpressionOperator,
    $dateFromParts: dateFromPartsExpressionOperator,
    $dateFromString: dateFromStringExpressionOperator,
    $dateToString: dateToStringExpressionOperator,
    $toDate: toDateExpressionOperator,
    $dateToParts: dateToPartsExpressionOperator,
    $year: yearExpressionOperator,
    $month: monthExpressionOperator,
    $week: weekExpressionOperator,
    $dayOfMonth: dayOfMonthExpressionOperator,
    $dayOfWeek: dayOfWeekExpressionOperator,
    $dayOfYear: dayOfYearExpressionOperator,
    $hour: hourExpressionOperator,
    $minute: minuteExpressionOperator,
    $second: secondExpressionOperator,
    $millisecond: millisecondExpressionOperator,
    $isoWeekYear: isoWeekYearExpressionOperator,
    $isoWeek: isoWeekExpressionOperator,
    $isoDayOfWeek: isoDayOfWeekExpressionOperator,
    $and: andExpressionOperator,
    $not: notExpressionOperator,
    $or: orExpressionOperator,
    $ceil: ceilExpressionOperator,
    $exp: expExpressionOperator,
    $floor: floorExpressionOperator,
    $ln: lnExpressionOperator,
    $log10: log10ExpressionOperator,
    $sqrt: sqrtExpressionOperator,
    $pow: powExpressionOperator,
    $log: logExpressionOperator,
    $round: roundExpressionOperator,
    $trunc: truncExpressionOperator,
    $sigmoid: sigmoidExpressionOperator,
    $acos: acosExpressionOperator,
    $asin: asinExpressionOperator,
    $atan: atanExpressionOperator,
    $sin: sinExpressionOperator,
    $cos: cosExpressionOperator,
    $tan: tanExpressionOperator,
    $sinh: sinhExpressionOperator,
    $cosh: coshExpressionOperator,
    $tanh: tanhExpressionOperator,
    $asinh: asinhExpressionOperator,
    $acosh: acoshExpressionOperator,
    $atanh: atanhExpressionOperator,
    $atan2: atan2ExpressionOperator,
    $degreesToRadians: degreesToRadiansExpressionOperator,
    $radiansToDegrees: radiansToDegreesExpressionOperator,
    $allElementsTrue: allElementsTrueExpressionOperator,
    $anyElementTrue: anyElementTrueExpressionOperator,
    $setDifference: setDifferenceExpressionOperator,
    $setEquals: setEqualsExpressionOperator,
    $setIntersection: setIntersectionExpressionOperator,
    $setIsSubset: setIsSubsetExpressionOperator,
    $setUnion: setUnionExpressionOperator,
    $indexOfBytes: indexOfBytesExpressionOperator,
    $strLenBytes: strLenBytesExpressionOperator,
    $substrBytes: substrBytesExpressionOperator,
    $strcasecmp: strcasecmpExpressionOperator,
    $substr: substrExpressionOperator,
    $regexFind: regexFindExpressionOperator,
    $regexFindAll: regexFindAllExpressionOperator,
    $regexMatch: regexMatchExpressionOperator,
    $replaceOne: replaceOneExpressionOperator,
    $split: splitExpressionOperator,
    $toBool: toBoolExpressionOperator,
    $toDouble: toDoubleExpressionOperator,
    $toInt: toIntExpressionOperator,
    $toObject: toObjectExpressionOperator,
    $toObjectId: toObjectIdExpressionOperator,
    $toUUID: toUUIDExpressionOperator,
    $type: typeExpressionOperator,
    $isNumber: isNumberExpressionOperator,
    $subtype: subtypeExpressionOperator,
    $tsSecond: timestampSecondExpressionOperator,
    $tsIncrement: timestampIncrementExpressionOperator,
    $getField: getFieldExpressionOperator,
    $rand: randExpressionOperator,
    $hash: hashExpressionOperator,
    $hexHash: hexHashExpressionOperator,
    $avg: avgExpressionOperator,
    $min: minExpressionOperator,
    $max: maxExpressionOperator,
    $stdDevPop: stdDevPopExpressionOperator,
    $stdDevSamp: stdDevSampExpressionOperator,
    $median: medianExpressionOperator,
    $percentile: percentileExpressionOperator,
    $minN: minNExpressionOperator,
    $maxN: maxNExpressionOperator,
    $top: topExpressionOperator,
    $bottom: bottomExpressionOperator,
    $topN: topNExpressionOperator,
    $bottomN: bottomNExpressionOperator,
    $similarityCosine: similarityCosineExpressionOperator,
    $similarityDotProduct: similarityDotProductExpressionOperator,
    $similarityEuclidean: similarityEuclideanExpressionOperator,
  };

  private readonly comparisonOperators = new Map<string, ComparisonExpressionOperator>();

  constructor(
    private readonly resolveOperator:
      (name: string) => BaseOperator<unknown, unknown> | undefined,
  ) {}

  evaluate(
    document: Record<string, unknown>,
    expression: unknown,
    variables: Readonly<Record<string, unknown>> = {
      ROOT: document,
      CURRENT: document,
    },
    nested = false,
  ): unknown {
    const scopedVariables: Readonly<Record<string, unknown>> = {
      ROOT: document,
      CURRENT: document,
      ...variables,
    };

    if (Array.isArray(expression)) {
      return expression.map(value =>
        this.evaluate(document, value, scopedVariables, nested),
      );
    }

    if (typeof expression === 'string' && expression.startsWith('$$')) {
      const [variable, ...path] = expression.slice(2).split('.');
      if (variable === 'REMOVE') {
        return path.length === 0 ? REMOVE_VARIABLE : undefined;
      }
      if (!Object.prototype.hasOwnProperty.call(scopedVariables, variable)) {
        throw expressionError(
          17276,
          `Use of undefined variable: ${variable}`,
        );
      }
      const value = scopedVariables[variable];
      if (path.length === 0) return value;
      const resolution = resolveFieldPath(value, path.join('.'));
      return resolution.exists ? resolution.values[0]?.value : undefined;
    }

    if (typeof expression === 'string' && expression.startsWith('$')) {
      const resolution = resolveFieldPath(
        scopedVariables.CURRENT,
        expression.slice(1),
      );
      return resolution.exists ? resolution.values[0]?.value : undefined;
    }

    if (
      expression === null ||
      typeof expression !== 'object' ||
      expression instanceof Date ||
      expression instanceof RegExp ||
      (
        typeof (expression as { _bsontype?: unknown })._bsontype === 'string'
      )
    ) {
      return expression;
    }

    const entries = Object.entries(expression);
    const expressionEntries = entries.filter(([name]) => name.startsWith('$'));
    if (expressionEntries.length === 0) {
      return Object.fromEntries(
        entries.map(([name, value]) =>
          [name, this.evaluate(document, value, scopedVariables, nested)],
        ),
      );
    }

    if (
      expressionEntries.length === 1 &&
      expressionEntries[0][0] === '$oid'
    ) {
      return Object.fromEntries(
        entries.map(([name, value]) =>
          [name, this.evaluate(document, value, scopedVariables, nested)],
        ),
      );
    }

    const [name, operand] = expressionEntries[0];
    const operator = this.getOperator(name);
    return operator.evaluate(operand, {
      variables: scopedVariables,
      nested,
      evaluate: (
        childExpression,
        childVariables = scopedVariables,
      ) => this.evaluate(
        document,
        childExpression,
        childVariables,
        true,
      ),
    });
  }

  validate(expression: unknown): void {
    if (Array.isArray(expression)) {
      expression.forEach(value => this.validate(value));
      return;
    }

    if (expression === null || typeof expression !== 'object') return;

    const entries = Object.entries(expression);
    const expressionEntries = entries.filter(([name]) => name.startsWith('$'));
    if (expressionEntries.length === 0) return;
    if (expressionEntries.length === 1 && expressionEntries[0][0] === '$oid') {
      return;
    }

    for (const [name, operand] of expressionEntries) {
      const operator = this.getOperator(name);
      operator.validate(operand);
      operator.children(operand).forEach(child => this.validate(child));
    }
  }

  matches(document: Record<string, unknown>, expression: unknown): boolean {
    return Boolean(this.evaluate(document, expression));
  }

  private getOperator(name: string): ExpressionOperator {
    const special = this.specialOperators[name];
    if (special) return special;

    const existing = this.comparisonOperators.get(name);
    if (existing) return existing;

    const comparison = QueryExpressionEvaluator.comparisonNames.has(name)
      ? this.resolveOperator(name)
      : undefined;
    if (!comparison) {
      throw expressionError(168, `Unrecognized expression '${name}'`);
    }

    const expressionOperator = new ComparisonExpressionOperator(name, comparison);
    this.comparisonOperators.set(name, expressionOperator);
    return expressionOperator;
  }
}

export function isRemoveVariable(value: unknown): boolean {
  return value === REMOVE_VARIABLE;
}
