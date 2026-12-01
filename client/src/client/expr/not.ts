import { MongoInvalidArgumentError } from '../../errors';
import { BaseOperator } from './operator';

type OperatorResolver = (name: string) => BaseOperator | undefined;

export class NotOperator extends BaseOperator {
  readonly name = '$not';

  constructor(private readonly resolveOperator: OperatorResolver) {
    super();
  }

  match(foundValue: any, queryValue: any, fieldKey?: string): boolean {
    if (
      queryValue === null ||
      typeof queryValue !== 'object' ||
      Array.isArray(queryValue) ||
      Object.keys(queryValue).length === 0 ||
      Object.keys(queryValue).some(operator => !operator.startsWith('$'))
    ) {
      throw new MongoInvalidArgumentError('$not requires a non-empty operator expression');
    }

    const matchesExpression = Object.entries(queryValue).every(([name, value]) => {
      const operator = name === '$not' ? undefined : this.resolveOperator(name);
      if (!operator) {
        throw new MongoInvalidArgumentError(`$not does not support operator ${name} in Sengo`);
      }
      return operator.match(foundValue, value, fieldKey);
    });

    return !matchesExpression;
  }

  compare(): boolean {
    return true;
  }

  expression(): boolean {
    return this.notImplemented('expression');
  }
}
