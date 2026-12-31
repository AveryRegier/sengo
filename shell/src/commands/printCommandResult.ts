type CursorResult = {
  next(): Promise<unknown | null>;
  close(): Promise<void>;
};

function isCursorResult(result: unknown): result is CursorResult {
  if (typeof result !== 'object' || result === null) return false;
  const candidate = result as Partial<CursorResult>;
  return typeof candidate.next === 'function' && typeof candidate.close === 'function';
}

export async function printCommandResult(result: unknown): Promise<void> {
  if (isCursorResult(result)) {
    try {
      let document = await result.next();
      while (document !== null) {
        console.log(JSON.stringify(document, null, 2));
        document = await result.next();
      }
    } finally {
      await result.close();
    }
    return;
  }

  if (result !== undefined) {
    console.log(JSON.stringify(result, null, 2));
  }
}
