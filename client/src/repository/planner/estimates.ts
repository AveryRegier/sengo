export type PlanEstimate = {
  candidateIds?: number;
  documentGets?: number;
  indexEntryReads: number;
  listOperations: number;
  indexBytes: number;
};

export function estimateIndexMemberships(
  keyCount: number,
  stats: { membershipCount: number; entryCount: number },
  order: 'average-first' | 'multiply-first',
): number {
  // Preserve each adapter's existing floating-point operation order.
  return order === 'average-first'
    ? keyCount * (stats.membershipCount / stats.entryCount)
    : keyCount * stats.membershipCount / stats.entryCount;
}

export function leafEstimate(options: {
  candidateIds?: number;
  indexEntryReads: number;
  listOperations: number;
  indexBytes: number;
}): PlanEstimate {
  return {
    candidateIds: options.candidateIds,
    documentGets: options.candidateIds,
    indexEntryReads: options.indexEntryReads,
    listOperations: options.listOperations,
    indexBytes: options.indexBytes,
  };
}

export function intersectionEstimate(estimates: readonly PlanEstimate[]): PlanEstimate {
  const candidateIds = Math.min(...estimates.map(estimate =>
    estimate.candidateIds ?? Number.POSITIVE_INFINITY
  ));
  return composedEstimate(estimates, candidateIds);
}

export function unionEstimate(
  estimates: readonly PlanEstimate[],
  collectionDocumentEstimate: number,
): PlanEstimate {
  const candidateIds = Math.min(
    estimates.reduce((sum, estimate) => sum + (estimate.candidateIds ?? 0), 0),
    collectionDocumentEstimate,
  );
  return composedEstimate(estimates, candidateIds);
}

function composedEstimate(
  estimates: readonly PlanEstimate[],
  candidateIds: number,
): PlanEstimate {
  return leafEstimate({
    candidateIds: Number.isFinite(candidateIds) ? candidateIds : undefined,
    indexEntryReads: estimates.reduce((sum, estimate) => sum + estimate.indexEntryReads, 0),
    listOperations: estimates.reduce((sum, estimate) => sum + estimate.listOperations, 0),
    indexBytes: estimates.reduce((sum, estimate) => sum + estimate.indexBytes, 0),
  });
}
