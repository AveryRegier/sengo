import { Chance } from 'chance';
import { createHash } from 'crypto';
import { Readable } from 'stream';
const chance = new Chance();

export class S3BucketSimulator {
  /** Short hash for debug output, unique per instance */
  /** Short hash for debug output, unique per instance (can be set externally for test determinism) */
  public _debugHash: string;
  private files: Record<string, string> = {};
  private accessLog: string[] = [];
  private indexAccessLog: { key: string; command: string }[] = [];
  private documentAccessLog: { key: string; command: string }[] = [];
  private listAccessLog: { prefix: string }[] = [];
  private getObjectCallCount: Record<string, number> = {};
  private etags: Record<string, string> = {}; // Store ETags for each file

  constructor(private readonly options: { etagMode?: 'random' | 'content' } = {}) {
    // Allow external override for deterministic test output
    this._debugHash = Math.random().toString(36).slice(2, 8);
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
    this.getObjectCallCount = {};
  }

  clearAccessLog() {
    this.accessLog = [];
    this.indexAccessLog = [];
    this.documentAccessLog = [];
    this.listAccessLog = [];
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
      !collectionName ||
      entry.prefix.startsWith(`${collectionName}/data/`)
    );
  }

  getListObjectsLog() {
    return [...this.listAccessLog];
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

  /**
   * Simulate AWS S3 ListObjectsV2Command response.
   * Returns { Contents: [{ Key }] } or { Contents: [] }.
   */
  listObjectsV2(prefixOrCmd: string | any = ''): { Contents: { Key: string; ETag: string }[] } {
    const prefix = typeof prefixOrCmd === 'string' ? prefixOrCmd : S3BucketSimulator.extractPrefix(prefixOrCmd);
    this.listAccessLog.push({ prefix });
    const keys = this.listObjects(prefix);
    return { Contents: keys.map(Key => ({ Key, ETag: this.etags[Key] })) }; // Include ETags in the response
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
