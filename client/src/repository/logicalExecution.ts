import {
  CancellableIterator,
  type CancellableAsyncIterable,
} from '../util/cancellableIterator.js';

export type CandidateIdIterable = AsyncIterable<string>;

export function intersectCandidateSets(
  seed: ReadonlySet<string>,
  restrictions: readonly ReadonlySet<string>[],
): Set<string> {
  const result = new Set<string>();
  for (const id of seed) {
    if (restrictions.every(restriction => restriction.has(id))) {
      result.add(id);
    }
  }
  return result;
}

export function unionCandidateSets(
  sets: readonly ReadonlySet<string>[],
): Set<string> {
  const result = new Set<string>();
  for (const set of sets) {
    for (const id of set) result.add(id);
  }
  return result;
}

export async function* iterateIntersectedCandidateIds(
  seed: CandidateIdIterable,
  restrictions: readonly ReadonlySet<string>[],
): AsyncGenerator<string, void, unknown> {
  const seen = new Set<string>();
  for await (const id of seed) {
    if (
      !seen.has(id) &&
      restrictions.every(restriction => restriction.has(id))
    ) {
      seen.add(id);
      yield id;
    }
  }
}

export async function* iterateUnionCandidateIds(
  sources: readonly CandidateIdIterable[],
  signal?: AbortSignal,
): AsyncGenerator<string, void, unknown> {
  const iterators = sources.map(source => source[Symbol.asyncIterator]());
  const exhausted = new Set<number>();
  const seen = new Set<string>();
  try {
    while (exhausted.size < iterators.length) {
      if (signal?.aborted) return;
      for (let index = 0; index < iterators.length; index++) {
        if (exhausted.has(index) || signal?.aborted) continue;
        const next = await iterators[index].next();
        if (next.done) {
          exhausted.add(index);
          continue;
        }
        if (!seen.has(next.value)) {
          seen.add(next.value);
          yield next.value;
        }
      }
    }
  } finally {
    await Promise.allSettled(iterators.map(iterator =>
      iterator.return?.(undefined)
    ));
  }
}

export class LogicalCandidateIterator<TInput, TOutput = TInput>
  extends CancellableIterator<TOutput> {
  private readonly abortController = new AbortController();
  private readonly entries: AsyncGenerator<TInput, void, unknown>;

  constructor(
    load: (signal: AbortSignal) => AsyncGenerator<TInput, void, unknown>,
    private readonly transform: (value: TInput) => TOutput = value =>
      value as unknown as TOutput,
  ) {
    super();
    this.entries = load(this.abortController.signal);
  }

  protected async readNext(): Promise<IteratorResult<TOutput>> {
    if (this.abortController.signal.aborted) {
      return { done: true, value: undefined };
    }
    const next = await this.entries.next();
    return next.done
      ? next
      : { done: false, value: this.transform(next.value) };
  }

  protected async onCancel(): Promise<void> {
    this.abortController.abort();
    await this.entries.return(undefined);
  }
}

export async function mergeOrderedCandidates<T>(options: {
  entries: readonly (readonly string[])[];
  limit: number;
  loadDocument: (id: string) => Promise<T | undefined>;
  compare: (left: T, right: T) => number;
  matches: (document: T) => boolean;
  getId: (document: T) => string;
}): Promise<{ matches: T[]; examined: number }> {
  type State = {
    ids: readonly string[];
    position: number;
    head?: { id: string; document: T };
  };

  const states: State[] = options.entries.map(ids => ({
    ids,
    position: 0,
  }));
  const loaded = new Map<string, Promise<T | undefined>>();
  const seen = new Set<string>();

  const advance = async (state: State): Promise<void> => {
    state.head = undefined;
    while (state.position < state.ids.length) {
      const id = state.ids[state.position++];
      if (seen.has(id)) continue;
      let pending = loaded.get(id);
      if (!pending) {
        pending = options.loadDocument(id);
        loaded.set(id, pending);
      }
      const document = await pending;
      if (document !== undefined) {
        const documentId = options.getId(document);
        if (!seen.has(documentId)) {
          state.head = { id: documentId, document };
          return;
        }
      }
    }
  };

  await Promise.all(states.map(advance));
  const matches: T[] = [];
  while (matches.length < options.limit) {
    const heads = states.flatMap(state => state.head ? [state.head] : []);
    if (heads.length === 0) break;
    heads.sort((left, right) =>
      options.compare(left.document, right.document)
    );
    const head = heads[0];
    const state = states.find(candidate =>
      candidate.head?.id === head.id
    );
    if (!state) break;

    if (!seen.has(head.id)) {
      seen.add(head.id);
      if (options.matches(head.document)) matches.push(head.document);
    }
    if (matches.length < options.limit) await advance(state);
  }

  return { matches, examined: loaded.size };
}
