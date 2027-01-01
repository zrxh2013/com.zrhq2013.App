const BASE58_ADDRESS = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;

export function isValidTargetAddress(value) {
  return BASE58_ADDRESS.test(String(value || '').trim());
}

function edgeAsset(edge) {
  return edge.kind || edge.asset || (edge.contract ? 'trc20' : 'trx');
}

function sameTransfer(left, right) {
  return left.txHash === right.txHash
    && left.source === right.source
    && left.target === right.target
    && (left.contract || null) === (right.contract || null)
    && (left.assetId || null) === (right.assetId || null)
    && Boolean(left.internal) === Boolean(right.internal)
    && String(left.value) === String(right.value);
}

function pathDedupKey(hops) {
  return hops.map((hop) => [
    hop.txHash,
    hop.source,
    hop.target,
    hop.contract || '',
    hop.assetId || '',
    hop.internal ? 'internal' : 'direct',
    hop.value,
  ].join(':')).join('|');
}

function orientPath(searchHops, direction) {
  const ordered = direction === 'in' ? [...searchHops].reverse() : searchHops;
  return ordered.map((hop) => hop.edge);
}

export function findObservedPaths(edges, startAddress, targetAddress, options = {}) {
  const start = String(startAddress || '');
  const target = String(targetAddress || '');
  const direction = options.direction === 'in' ? 'in' : 'out';
  const limit = Math.min(8, Math.max(1, Number(options.limit) || 5));
  const maxExpansions = Math.min(50_000, Math.max(1_000, Number(options.maxExpansions) || 20_000));

  if (!start || !target || start === target || !Array.isArray(edges)) return [];

  const adjacency = new Map();
  for (const edge of edges) {
    if (!edge?.source || !edge?.target || edge.source === edge.target) continue;
    const from = direction === 'out' ? edge.source : edge.target;
    const to = direction === 'out' ? edge.target : edge.source;
    if (!adjacency.has(from)) adjacency.set(from, []);
    adjacency.get(from).push({ from, to, edge });
  }

  for (const outgoing of adjacency.values()) {
    outgoing.sort((a, b) => (b.edge.timestamp || 0) - (a.edge.timestamp || 0));
  }

  const queue = [{ address: start, hops: [], visited: new Set([start]) }];
  const found = [];
  const seenPaths = new Set();
  let expansions = 0;

  while (queue.length && found.length < limit && expansions < maxExpansions) {
    const current = queue.shift();
    expansions += 1;

    if (current.address === target) {
      const hops = orientPath(current.hops, direction);
      const key = pathDedupKey(hops);
      if (!seenPaths.has(key)) {
        seenPaths.add(key);
        found.push({
          index: found.length,
          hopCount: hops.length,
          addresses: [hops[0]?.source, ...hops.map((hop) => hop.target)].filter(Boolean),
          hops: hops.map((hop, hopIndex) => ({
            ...hop,
            pathIndex: hopIndex,
            asset: edgeAsset(hop),
          })),
          firstTimestamp: hops.reduce((min, hop) => (
            hop.timestamp && (!min || hop.timestamp < min) ? hop.timestamp : min
          ), null),
          lastTimestamp: hops.reduce((max, hop) => (
            hop.timestamp && hop.timestamp > max ? hop.timestamp : max
          ), null),
        });
      }
      continue;
    }

    const outgoing = adjacency.get(current.address) || [];
    for (const step of outgoing) {
      if (current.visited.has(step.to)) continue;
      const visited = new Set(current.visited);
      visited.add(step.to);
      queue.push({
        address: step.to,
        hops: [...current.hops, step],
        visited,
      });
    }
  }

  return found;
}

export function edgeBelongsToPath(edge, path) {
  if (!path?.hops?.length) return false;
  return path.hops.some((hop) => (
    hop.source === edge.source
    && hop.target === edge.target
    && (hop.contract || null) === (edge.contract || null)
    && (hop.assetId || null) === (edge.assetId || null)
    && Boolean(hop.internal) === Boolean(edge.internal)
    && (
      hop.txHash === edge.txHash
      || (Array.isArray(edge.txHashes) && edge.txHashes.includes(hop.txHash))
    )
  ));
}

export function pathContainsAddress(path, address) {
  return Boolean(path?.addresses?.includes(address));
}

export { sameTransfer };
