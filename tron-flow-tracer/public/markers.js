export const MARKER_LABELS = Object.freeze({
  none: '仅备注',
  review: '待复核',
  watch: '重点关注',
  risk: '风险疑点',
  verified: '已核验',
});

export const MARKER_STORAGE_KEY = 'flowscope.amount-markers.v1';

export function normalizeTxHash(value) {
  const hash = String(value || '').trim().replace(/^0x/i, '').toLowerCase();
  return /^[0-9a-f]{64}$/.test(hash) ? hash : '';
}

export function transferFingerprint(transfer) {
  if (!transfer || typeof transfer !== 'object') return '';
  const txHash = normalizeTxHash(transfer.txHash || transfer.hash || transfer.transactionId);
  if (!txHash) return '';

  const from = String(transfer.from || transfer.source || '');
  const to = String(transfer.to || transfer.target || '');
  const contract = String(transfer.contract || (transfer.kind === 'trc20' ? transfer.asset : '') || '');
  const trc10Id = transfer.assetId
    || (transfer.kind === 'trc10' && /^\d+$/.test(String(transfer.asset || '')) ? transfer.asset : '');
  let asset = contract;
  if (!asset && (transfer.kind === 'trc10' || trc10Id)) asset = `TRC10:${trc10Id || 'unknown'}`;
  if (!asset) {
    const fallback = String(transfer.asset || '');
    asset = transfer.kind === 'trx' || !fallback || fallback === 'trx' ? 'TRX' : fallback;
  }
  const value = String(transfer.value ?? transfer.amountRaw ?? '0');
  return [txHash, from, to, asset, value].join('|');
}

export function findAmountMarker(markers, network, transfer) {
  const key = transferFingerprint(transfer);
  if (!key || !Array.isArray(markers)) return null;
  return markers.find((marker) => marker.network === network && marker.key === key) || null;
}

export function markerLabel(marker) {
  if (!marker) return '';
  return MARKER_LABELS[marker.label] || MARKER_LABELS.none;
}

export function markerTitle(marker) {
  if (!marker) return '';
  return [markerLabel(marker), marker.note].filter(Boolean).join(' · ');
}

export function sanitizeStoredMarkers(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => item && typeof item === 'object')
    .map((item) => {
      const key = String(item.key || '');
      const txHash = normalizeTxHash(item.txHash || key.split('|')[0]);
      if (!key || !txHash || !['mainnet', 'nile'].includes(item.network)) return null;
      const label = Object.hasOwn(MARKER_LABELS, item.label) ? item.label : 'none';
      return {
        key,
        network: item.network,
        txHash,
        from: String(item.from || ''),
        to: String(item.to || ''),
        contract: String(item.contract || ''),
        assetId: item.assetId ? String(item.assetId) : null,
        kind: ['trx', 'trc10', 'trc20'].includes(item.kind) ? item.kind : '',
        symbol: String(item.symbol || ''),
        decimals: item.decimals === null || item.decimals === undefined || item.decimals === ''
          ? null
          : (Number.isFinite(Number(item.decimals)) ? Number(item.decimals) : null),
        value: String(item.value ?? '0'),
        timestamp: item.timestamp ?? null,
        label,
        note: String(item.note || '').slice(0, 500),
        createdAt: item.createdAt || null,
        updatedAt: item.updatedAt || null,
      };
    })
    .filter(Boolean);
}
