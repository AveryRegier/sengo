// Sengo MongoDB-compatible error types (clean room, based only on public API docs)
// See: https://mongodb.github.io/node-mongodb-native/6.17/

/**
 * Base MongoDB error class for Sengo. All MongoDB errors inherit from this.
 */
export class MongoError extends Error {
  code?: string | number;
  cause?: Error;
  constructor(message?: string, options?: { cause?: Error }) {
    super(message);
    this.name = 'MongoError';
    if (options?.cause) {
      this.cause = options.cause;
    } 
  }
}

/**
 * Error thrown for network-related issues.
 */
export class MongoNetworkError extends MongoError {
  constructor(message?: string, options?: { cause?: Error }) {
    super(message, options);
    this.name = 'MongoNetworkError';
  }
}

/**
 * A network failure whose write outcome could not be safely resolved.
 */
export class MongoWriteOutcomeUnknownError extends MongoNetworkError {
  constructor(message?: string, options?: { cause?: Error }) {
    super(message, options);
    this.name = 'MongoWriteOutcomeUnknownError';
  }
}

/**
 * Error thrown when a timeout occurs.
 */
export class MongoTimeoutError extends MongoNetworkError {
  constructor(message?: string, options?: { cause?: Error }) {
    super(message, options);
    this.name = 'MongoTimeoutError';
  }
}

/**
 * Error thrown when a command or feature is not implemented.
 */
export class MongoNotImplementedError extends MongoError {
  constructor(message?: string, options?: { cause?: Error }) {
    super(message, options);
    this.name = 'MongoNotImplementedError';
  }
}

/**
 * Error thrown for errors related to MongoDB server responses.
 * Parent for e.g. MongoBulkWriteError.
 */
export class MongoServerError extends MongoError {
  constructor(message?: string, options?: { cause?: Error }) {
    super(message, options);
    this.name = 'MongoServerError';
  }
}

export type MongoBulkWriteErrorEntry = {
  index: number;
  code?: string | number;
  errmsg: string;
  error: Error;
};

export type MongoBulkWriteResult = {
  acknowledged: true;
  insertedCount: number;
  insertedIds: Record<number, unknown>;
  matchedCount?: number;
  modifiedCount?: number;
  deletedCount?: number;
  upsertedCount?: number;
  upsertedIds?: Record<number, unknown>;
};

/**
 * Error thrown for bulk write operations (e.g., when one or more writes fail in a bulk operation).
 */
export class MongoBulkWriteError extends MongoServerError {
  readonly writeErrors: MongoBulkWriteErrorEntry[];
  readonly result?: MongoBulkWriteResult;

  constructor(
    message?: string,
    options?: { cause?: Error },
    details?: { writeErrors?: MongoBulkWriteErrorEntry[]; result?: MongoBulkWriteResult },
  ) {
    super(message, options);
    this.name = 'MongoBulkWriteError';
    this.writeErrors = details?.writeErrors ?? [];
    this.result = details?.result;
  }
}

/**
 * Error thrown for client-side errors (invalid arguments, parse errors, etc).
 * Parent for MongoInvalidArgumentError, MongoParseError, MongoClientClosedError.
 */
export class MongoClientError extends MongoError {
  constructor(message?: string, options?: { cause?: Error }) {
    super(message, options);
    this.name = 'MongoClientError';
  }
}

/**
 * Error thrown when an operation is attempted on a closed client.
 */
export class MongoClientClosedError extends MongoClientError {
  constructor(message?: string, options?: { cause?: Error }) {
    super(message, options);
    this.name = 'MongoClientClosedError';
  }
}

/**
 * Error thrown when an invalid argument is provided to a MongoDB method.
 */
export class MongoInvalidArgumentError extends MongoClientError {
  constructor(message?: string, options?: { cause?: Error }) {
    super(message, options);
    this.name = 'MongoInvalidArgumentError';
  }
}

/**
 * Error thrown when a parsing error occurs (e.g., invalid connection string).
 */
export class MongoParseError extends MongoClientError {
  constructor(message?: string, options?: { cause?: Error }) {
    super(message, options);
    this.name = 'MongoParseError';
  }
}

/**
 * Error thrown when a unique key constraint is violated (e.g., duplicate _id or unique index).
 * MongoDB code: 11000 (E11000 duplicate key error collection)
 */
export class DuplicateKeyError extends MongoServerError {
  code: number = 11000;
  constructor(message?: string, options?: { cause?: Error }) {
    super(message, options);
    this.name = 'DuplicateKeyError';
  }
}

export class CannotIndexParallelArraysError extends MongoServerError {
  code: number = 171;
}

/**
 * Error thrown when an S3 conditional write (IfMatch/IfNoneMatch) fails after max retries.
 * Indicates that concurrent modifications prevent the operation from succeeding.
 * S3 status: 412 (Precondition Failed)
 */
export class PreconditionFailedError extends MongoServerError {
  constructor(message?: string, options?: { cause?: Error }) {
    super(message, options);
    this.name = 'PreconditionFailedError';
  }
}

// Add more error types as needed, based only on the public API documentation.
