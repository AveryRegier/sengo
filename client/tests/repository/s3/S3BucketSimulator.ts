import { Chance } from 'chance';
import { createHash } from 'crypto';
import { Readable } from 'stream';
import type { SengoCollection } from '../../../src/client/collection';
import { S3CollectionStore } from '../../../src/repository/s3/s3CollectionStore';
const chance = new Chance();

export class S3BucketSimulator {
  /** Short hash for debug output, unique per instance */
  /** Short hash for debug output, unique per instance (can be set externally for test determinism) */
  public _debugHash: string;
  private files: Record<string, string> = {};
  private accessLog: string[] = [];
  private indexAccessLog: { key: string; command: string }[] = [];
  private documentAccessLog: { key: string; command: string }[] = [];
  private listAccessLog: { prefix: string; token?: string; delimiter?: string }[] = [];
  private requestLog: { name: string; key?: string; prefix?: string }[] = [];
  private getObjectCallCount: Record<string, number> = {};
  private etags: Record<string, string> = {}; // Store ETags for each file
  private activeRequests = 0;
  private trackedRequests = 0;
  private peakRequests = 0;
  private requestFilter: (command: unknown) => boolean = () => true;
  private requestDelayMs = 0;
  private afterRequest?: (command: unknown) => Promise<void>;

  constructor(private readonly options: { etagMode?: 'random' | 'content'; pageSize?: number } = {}) {
    if (options.pageSize !== undefined &&
        (!Number.isInteger(options.pageSize) || options.pageSize < 1 || options.pageSize > 1000)) {
      throw new Error('pageSize must be an integer between 1 and 1000');
    }
    // Allow external override for deterministic test output
    this._debugHash = Math.random().toString(36).slice(2, 8);
  }

  attach<T>(
    target: SengoCollection<T> | S3CollectionStore<T>,
    send: typeof this.handleCommand = command => this.send(command),
  ): void {
    const store = target instanceof S3CollectionStore ? target : target.store;
    if (!(store instanceof S3CollectionStore)) {
      throw new Error('Expected an S3 collection store');
    }
    store['s3'].send = send;
  }

  setRequestDelay(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) throw new Error('Invalid request delay');
    this.requestDelayMs = ms;
  }

  getActiveRequests(): number {
    return this.activeRequests;
  }

  getPeakRequests(): number {
    return this.peakRequests;
  }

  trackRequests(predicate: (command: unknown) => boolean): void {
    if (this.activeRequests !== 0) throw new Error('Cannot change request tracking while requests are active');
    this.requestFilter = predicate;
    this.peakRequests = 0;
  }

  resetPeakRequests(): void {
    this.peakRequests = this.trackedRequests;
  }

  barrierRequests(predicate: (command: unknown) => boolean, count: number, parties = 2): () => void {
    if (!Number.isInteger(count) || count < 0 || !Number.isInteger(parties) || parties < 1 || count % parties !== 0) {
      throw new Error('Invalid request barrier');
    }
    if (this.afterRequest) throw new Error('A request barrier is already active');
    let remaining = count;
    let arrivals = 0;
    let release!: () => void;
    let round = new Promise<void>(resolve => { release = resolve; });
    this.afterRequest = async command => {
      if (remaining === 0 || !predicate(command)) return;
      const current = round;
      arrivals++;
      remaining--;
      if (arrivals === parties) {
        arrivals = 0;
        release();
        round = new Promise<void>(resolve => { release = resolve; });
      }
      await current;
    };
    return () => {
      this.afterRequest = undefined;
      release();
    };
  }

  async send(command: unknown) {
    if (typeof command !== 'object' || command === null) {
      throw new Error('Expected an S3 command');
    }
    const input = 'input' in command && typeof command.input === 'object' && command.input !== null
      ? command.input
      : {};
    this.requestLog.push({
      name: command.constructor.name,
      key: 'Key' in input && typeof input.Key === 'string' ? input.Key : undefined,
      prefix: 'Prefix' in input && typeof input.Prefix === 'string' ? input.Prefix : undefined,
    });
    const tracked = this.requestFilter(command);
    this.activeRequests++;
    if (tracked) {
      this.trackedRequests++;
      this.peakRequests = Math.max(this.peakRequests, this.trackedRequests);
    }
    try {
      if (this.requestDelayMs > 0) {
        await new Promise(resolve => setTimeout(resolve, this.requestDelayMs));
      }
      try {
        return await this.handleCommand(command);
      } finally {
        await this.afterRequest?.(command);
      }
    } finally {
      this.activeRequests--;
      if (tracked) this.trackedRequests--;
    }
  }
  /**
   * Dump the current S3 state for debug (returns a shallow copy of the bucket)
   */
  dump() {
    return { ...this.files };
  }

  // --- Command normalization helpers ---
  static extractKey(cmd: any): string | undefined {
    if (!cmd) return undefined;
    if (typeof cmd === 'string') return cmd;
    // Try direct property access (for proxies/mocks)
    let input = cmd.input;
    if (!input && typeof cmd === 'object') {
      input = Object.getOwnPropertyDescriptor(cmd, 'input')?.value;
    }
    if (input && (input.Key || input.key)) return input.Key || input.key;
    if (cmd.Key || cmd.key) return cmd.Key || cmd.key;
    // Try to find a key property anywhere
    if (typeof cmd === 'object') {
      for (const k of Object.keys(cmd)) {
        if (k.toLowerCase() === 'key') return cmd[k];
      }
    }
    // Fallback: try to extract from JSON string
    try {
      const str = JSON.stringify(cmd);
      const match = str.match(/"Key"\s*:\s*"([^"]+)"/);
      if (match) return match[1];
    } catch {}
    // eslint-disable-next-line no-console
    console.warn('extractKey: Could not extract key from', cmd);
    return undefined;
  }

  static extractIfMatch(cmd: any): string | undefined {
    if (!cmd) return undefined;
    let input = cmd.input;
    if (!input && typeof cmd === 'object') {
      input = Object.getOwnPropertyDescriptor(cmd, 'input')?.value;
    }
    if (input && input.IfMatch) return input.IfMatch;
    if (cmd.IfMatch) return cmd.IfMatch;
    return undefined;
  }

  static extractIfNoneMatch(cmd: any): string | undefined {
    if (!cmd) return undefined;
    let input = cmd.input;
    if (!input && typeof cmd === 'object') {
      input = Object.getOwnPropertyDescriptor(cmd, 'input')?.value;
    }
    if (input && input.IfNoneMatch) return input.IfNoneMatch;
    if (cmd.IfNoneMatch) return cmd.IfNoneMatch;
    return undefined;
  }
  static extractBody(cmd: any): string | undefined {
    if (!cmd) return undefined;
    if (typeof cmd === 'string') return undefined;
    let input = cmd.input;
    if (!input && typeof cmd === 'object') {
      input = Object.getOwnPropertyDescriptor(cmd, 'input')?.value;
    }
    if (input && (input.Body || input.body)) {
      const val = input.Body || input.body;
      return typeof val === 'string' ? val : (val?.toString?.() ?? '');
    }
    if (cmd.Body || cmd.body) return typeof cmd.Body === 'string' ? cmd.Body : (cmd.Body?.toString?.() ?? '');
    // Try to find a body property anywhere
    if (typeof cmd === 'object') {
      for (const k of Object.keys(cmd)) {
        if (k.toLowerCase() === 'body') {
          const val = cmd[k];
          return typeof val === 'string' ? val : (val?.toString?.() ?? '');
        }
      }
    }
    // Fallback: try to extract from JSON string
    try {
      const str = JSON.stringify(cmd);
      const match = str.match(/"Body"\s*:\s*"([^"]+)"/);
      if (match) return match[1];
    } catch {}
    // eslint-disable-next-line no-console
    console.warn('extractBody: Could not extract body from', cmd);
    return undefined;
  }
  static extractPrefix(cmd: any): string {
    if (!cmd) return '';
    if (typeof cmd === 'string') return cmd;
    let input = cmd.input;
    if (!input && typeof cmd === 'object') {
      input = Object.getOwnPropertyDescriptor(cmd, 'input')?.value;
    }
    if (input && (input.Prefix || input.prefix)) return input.Prefix || input.prefix;
    if (cmd.Prefix || cmd.prefix) return cmd.Prefix || cmd.prefix;
    // Try to find a prefix property anywhere
    if (typeof cmd === 'object') {
      for (const k of Object.keys(cmd)) {
        if (k.toLowerCase() === 'prefix') return cmd[k];
      }
    }
    // Fallback: try to extract from JSON string
    try {
      const str = JSON.stringify(cmd);
      const match = str.match(/"Prefix"\s*:\s*"([^"]+)"/);
      if (match) return match[1];
    } catch {}
    return '';
  }

  // --- S3-like API accepting either key/values or command objects ---
  putObject(keyOrCmd: string | any, body?: string) {
    const key = typeof keyOrCmd === 'string' ? keyOrCmd : S3BucketSimulator.extractKey(keyOrCmd);
    const b = body !== undefined ? body : S3BucketSimulator.extractBody(keyOrCmd);
    const ifMatch = S3BucketSimulator.extractIfMatch(keyOrCmd);
    const ifNoneMatch = S3BucketSimulator.extractIfNoneMatch(keyOrCmd);
    
    if (!key) throw new Error('putObject: missing key');
    if (b === undefined) throw new Error('putObject: missing body');

    // Handle IfNoneMatch: '*' (fail if key exists)
    if (ifNoneMatch === '*' && key in this.files) {
      const err: any = new Error('PreconditionFailed');
      err.name = 'PreconditionFailed';
      err.$metadata = { httpStatusCode: 412 };
      throw err;
    }

    // Handle IfMatch: <ETag> (fail if ETag mismatch or key doesn't exist)
    if (ifMatch !== undefined) {
      if (!(key in this.files)) {
        const err: any = new Error('PreconditionFailed');
        err.name = 'PreconditionFailed';
        err.$metadata = { httpStatusCode: 412 };
        throw err;
      }
      if (this.etags[key] !== ifMatch) {
        const err: any = new Error('PreconditionFailed');
        err.name = 'PreconditionFailed';
        err.$metadata = { httpStatusCode: 412 };
        throw err;
      }
    }

    this.files[key] = b;
    this.etags[key] = this.options.etagMode === 'content'
      ? `"${createHash('md5').update(b, 'utf8').digest('hex')}"`
      : chance.guid();
    // Log all index/document file writes
    if (key.includes('/indices/')) {
      this.indexAccessLog.push({ key, command: 'putObject' });
    } else if (key.includes('/data/')) {
      this.documentAccessLog.push({ key, command: 'putObject' });
    }
    // For backward compatibility
    this.accessLog.push(key);
    return { ETag: this.etags[key] }; // Return the ETag in the response
  }

  getObject(keyOrCmd: string | any) {
    const key = typeof keyOrCmd === 'string' ? keyOrCmd : S3BucketSimulator.extractKey(keyOrCmd);
    if (!key) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
    // Log all index/document file reads
    if (key.includes('/indices/')) {
      this.indexAccessLog.push({ key, command: 'getObject' });
    } else if (key.includes('/data/')) {
      this.documentAccessLog.push({ key, command: 'getObject' });
    }
    // For backward compatibility
    this.accessLog.push(key);
    this.getObjectCallCount[key] = (this.getObjectCallCount[key] || 0) + 1;
    if (!(key in this.files)) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
    return {
      Body: Readable.from([this.files[key]]),
      ETag: this.etags[key], // Include the ETag in the response
    };
  }

  headObject(keyOrCmd: string | any) {
    const key = typeof keyOrCmd === 'string' ? keyOrCmd : S3BucketSimulator.extractKey(keyOrCmd);
    if (!key) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
    
    // Log before checking existence to track all access attempts
    if (key.includes('/indices/')) {
      this.indexAccessLog.push({ key, command: 'headObject' });
    } else if (key.includes('/data/')) {
      this.documentAccessLog.push({ key, command: 'headObject' });
    }
    
    if (!(key in this.files)) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });

    return {
      ContentLength: this.files[key].length,
      ETag: this.etags[key], // Include the ETag in the response
    };
  }

  deleteObject(keyOrCmd: string | any) {
    const key = typeof keyOrCmd === 'string' ? keyOrCmd : S3BucketSimulator.extractKey(keyOrCmd);
    if (!key) return { DeleteMarker: false };
    const ifMatch = S3BucketSimulator.extractIfMatch(keyOrCmd);
    if (ifMatch !== undefined && (!(key in this.files) || (ifMatch !== '*' && this.etags[key] !== ifMatch))) {
      const error = Object.assign(new Error('PreconditionFailed'), {
        name: 'PreconditionFailed',
        $metadata: { httpStatusCode: 412 },
      });
      throw error;
    }
    // Log all index/document file deletes
    if (key.includes('/indices/')) {
      this.indexAccessLog.push({ key, command: 'deleteObject' });
    } else if (key.includes('/data/')) {
      this.documentAccessLog.push({ key, command: 'deleteObject' });
    }
    // For backward compatibility
    this.accessLog.push(key);
    const existed = key in this.files;
    delete this.files[key];
    delete this.etags[key]; // Remove the ETag for the deleted file
    return { DeleteMarker: existed };
  }

  clear() {
    this.files = {};
    this.etags = {}; // Clear ETags
    this.accessLog = [];
    this.indexAccessLog = [];
    this.documentAccessLog = [];
    this.listAccessLog = [];
    this.requestLog = [];
    this.getObjectCallCount = {};
  }

  clearAccessLog() {
    this.accessLog = [];
    this.indexAccessLog = [];
    this.documentAccessLog = [];
    this.listAccessLog = [];
    this.requestLog = [];
  }

  getAccessLog() {
    return [...this.accessLog];
  }

  getIndexAccessLog() {
    return [...this.indexAccessLog.map(entry => entry.key)];
  }

  getDocumentAccessLog() {
    return [...this.documentAccessLog.map(entry => entry.key)];
  }

  getIndexAccessLogDetailed() {
    return [...this.indexAccessLog];
  }

  getDocumentAccesses(command?: string) {
    return this.documentAccessLog.filter(entry =>
      !command || entry.command === command
    );
  }

  getIndexAccesses(command?: string, keySegment?: string) {
    return this.indexAccessLog.filter(entry =>
      (!command || entry.command === command) &&
      (!keySegment || entry.key.includes(keySegment))
    );
  }

  getAccesses(command?: string) {
    return [...this.indexAccessLog, ...this.documentAccessLog].filter(entry =>
      !command || entry.command === command
    );
  }

  getGets() {
    return this.getAccesses('getObject');
  }

  getPuts() {
    return this.getAccesses('putObject');
  }

  getHeads() {
    return this.getAccesses('headObject');
  }

  getDeletes() {
    return this.getAccesses('deleteObject');
  }

  getDocumentGets() {
    return this.getDocumentAccesses('getObject');
  }

  getDocumentHeads() {
    return this.getDocumentAccesses('headObject');
  }

  getDocumentPuts() {
    return this.getDocumentAccesses('putObject');
  }

  getDocumentDeletes() {
    return this.getDocumentAccesses('deleteObject');
  }

  getIndexGets(keySegment?: string) {
    return this.getIndexAccesses('getObject', keySegment);
  }

  getIndexHeads(keySegment?: string) {
    return this.getIndexAccesses('headObject', keySegment);
  }

  getIndexPuts(keySegment?: string) {
    return this.getIndexAccesses('putObject', keySegment);
  }

  getIndexDeletes() {
    return this.getIndexAccesses('deleteObject');
  }

  getIndexEntryGets() {
    return this.indexAccessLog.filter(entry =>
      entry.command === 'getObject' &&
      entry.key.slice(entry.key.indexOf('/indices/') + '/indices/'.length)
        .includes('/')
    );
  }

  getCollectionListRequests(collectionName?: string) {
    return this.listAccessLog.filter(entry =>
      collectionName
        ? entry.prefix.startsWith(`${collectionName}/data/`)
        : entry.prefix.includes('/data/')
    );
  }

  getIndexListRequests(collectionName?: string) {
    return this.listAccessLog.filter(entry =>
      collectionName
        ? entry.prefix.startsWith(`${collectionName}/indices/`)
        : entry.prefix.includes('/indices/')
    );
  }

  getListObjectsLog() {
    return [...this.listAccessLog];
  }

  getRequests() {
    return [...this.requestLog];
  }

  /**
   * Get all logs with detailed information (command type and key)
   */
  getLogs(): { command: string; key: string }[] {
    return [...this.indexAccessLog, ...this.documentAccessLog];
  }

  /**
   * Clear all logs
   */
  clearLogs() {
    this.clearAccessLog();
  }

  listObjects(prefix: string = ''): string[] {
    return Object.keys(this.files).filter(k => k.startsWith(prefix));
  }

  listObjectsV2(prefixOrCmd: string | any = '') {
    const prefix = typeof prefixOrCmd === 'string' ? prefixOrCmd : S3BucketSimulator.extractPrefix(prefixOrCmd);
    const input = typeof prefixOrCmd === 'string' ? {} : (prefixOrCmd.input ?? prefixOrCmd);
    const token: string | undefined = input.ContinuationToken;
    const delimiter: string | undefined = input.Delimiter;
    const maxKeys: number = Math.min(input.MaxKeys ?? 1000, this.options.pageSize ?? 1000, 1000);
    if (!Number.isInteger(maxKeys) || maxKeys < 0) throw new Error('Invalid MaxKeys');
    this.listAccessLog.push({ prefix, token, delimiter });

    const entries = new Map<string, 'key' | 'prefix'>();
    for (const key of this.listObjects(prefix)) {
      const remainder = key.slice(prefix.length);
      const boundary = delimiter ? remainder.indexOf(delimiter) : -1;
      if (delimiter && boundary >= 0) {
        entries.set(prefix + remainder.slice(0, boundary + delimiter.length), 'prefix');
      } else {
        entries.set(key, 'key');
      }
    }
    const compareKeys = (left: string, right: string) =>
      Buffer.compare(Buffer.from(left, 'utf8'), Buffer.from(right, 'utf8'));
    const sorted = [...entries.keys()].sort(compareKeys);
    let start = 0;
    if (token !== undefined) {
      const decoded = Buffer.from(token, 'base64url').toString('utf8');
      if (!decoded || Buffer.from(decoded).toString('base64url') !== token) {
        throw new Error('Invalid continuation token');
      }
      start = sorted.findIndex(key => compareKeys(key, decoded) > 0);
      if (start < 0) start = sorted.length;
    } else if (typeof input.StartAfter === 'string') {
      start = sorted.findIndex(key => compareKeys(key, input.StartAfter) > 0);
      if (start < 0) start = sorted.length;
    }
    const page = sorted.slice(start, start + maxKeys);
    const isTruncated = maxKeys > 0 && start + page.length < sorted.length;
    return {
      Contents: page.filter(key => entries.get(key) === 'key').map(Key => ({ Key, ETag: this.etags[Key] })),
      CommonPrefixes: page.filter(key => entries.get(key) === 'prefix').map(Prefix => ({ Prefix })),
      KeyCount: page.length,
      IsTruncated: isTruncated,
      ...(isTruncated ? { NextContinuationToken: Buffer.from(page[page.length - 1]).toString('base64url') } : {}),
    };
  }

  getFile(key: string) {
    return this.files[key];
  }

  /**
   * Handle any S3 command object, dispatching to the correct simulator method.
   * Returns S3-like responses or dummy values for unknown commands.
   * Supports both AWS SDK command instances and plain objects with a .type property.
   */
  handleCommand(cmd: any): Promise<any> {
    // Prefer .type property (plain-object mock), fallback to constructor name
    const type = cmd?.type || cmd?.constructor?.name;
    switch (type) {
      case 'PutObjectCommand':
        return Promise.resolve(this.putObject(cmd));
      case 'GetObjectCommand':
        return Promise.resolve(this.getObject(cmd));
      case 'DeleteObjectCommand':
        return Promise.resolve(this.deleteObject(cmd));
      case 'ListObjectsV2Command':
        // Always return { Contents: [...] }
        return Promise.resolve(this.listObjectsV2(cmd));
      case 'HeadObjectCommand':
        return Promise.resolve(this.headObject(cmd));
      default:
        // Unknown command: mimic S3 by returning an empty object
        // eslint-disable-next-line no-console
        console.warn('S3BucketSimulator: Unknown command', type, cmd);
        return Promise.resolve({});
    }
  }
}
