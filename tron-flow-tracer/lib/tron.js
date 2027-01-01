import crypto from 'node:crypto';

const NETWORKS = {
  mainnet: {
    base: 'https://api.trongrid.io',
    label: 'TRON 主网',
    explorer: 'https://tronscan.org',
  },
  nile: {
    base: 'https://nile.trongrid.io',
    label: 'Nile 测试网',
    explorer: 'https://nile.tronscan.org',
  },
};

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const TRANSFER_TOPIC = 'ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const ADDRESS_PREFIX = '41';

const KNOWN_TOKENS = {
  mainnet: {
    TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t: {
      symbol: 'USDT',
      decimals: 6,
      name: 'Tether USD',
    },
  },
  nile: {},
};

const requestCache = new Map();
const metadataCache = new Map();
const pendingMetadata = new Map();
const CACHE_LIMIT = 500;

export class TronApiError extends Error {
  constructor(message, status = 502, code = 'TRON_API_ERROR') {
    super(message);
    this.name = 'TronApiError';
    this.status = status;
    this.code = code;
  }
}

export function normalizeNetwork(value) {
  const network = String(value || 'mainnet').toLowerCase();
  if (!NETWORKS[network]) {
    throw new TronApiError('不支持的网络，仅支持 mainnet 或 nile', 400, 'INVALID_NETWORK');
  }
  return network;
}

export function networkInfo(network) {
  return NETWORKS[network];
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest();
}

function base58Encode(buffer) {
  let value = BigInt(`0x${buffer.toString('hex') || '0'}`);
  let output = '';
  while (value > 0n) {
    const remainder = Number(value % 58n);
    output = BASE58_ALPHABET[remainder] + output;
    value /= 58n;
  }
  for (const byte of buffer) {
    if (byte !== 0) break;
    output = `1${output}`;
  }
  return output;
}

function base58Decode(input) {
  let value = 0n;
  for (const char of input) {
    const index = BASE58_ALPHABET.indexOf(char);
    if (index < 0) throw new Error('invalid base58 character');
    value = value * 58n + BigInt(index);
  }
  let hex = value.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  const decoded = Buffer.from(hex, 'hex');
  let leadingZeros = 0;
  for (const char of input) {
    if (char !== '1') break;
    leadingZeros += 1;
  }
  return Buffer.concat([Buffer.alloc(leadingZeros), decoded]);
}

export function hexToBase58(input) {
  if (!input) return null;
  let hex = String(input).trim().replace(/^0x/i, '');
  if (hex.length === 40) hex = `${ADDRESS_PREFIX}${hex}`;
  if (!/^[0-9a-fA-F]{42}$/.test(hex) || !hex.toLowerCase().startsWith(ADDRESS_PREFIX)) {
    return null;
  }
  const payload = Buffer.from(hex, 'hex');
  const checksum = sha256(sha256(payload)).subarray(0, 4);
  return base58Encode(Buffer.concat([payload, checksum]));
}

export function base58ToHex(input) {
  try {
    const decoded = base58Decode(String(input).trim());
    if (decoded.length !== 25) return null;
    const payload = decoded.subarray(0, 21);
    const checksum = decoded.subarray(21);
    const expected = sha256(sha256(payload)).subarray(0, 4);
    if (!crypto.timingSafeEqual(checksum, expected)) return null;
    if (payload[0] !== 0x41) return null;
    return payload.toString('hex');
  } catch {
    return null;
  }
}

export function normalizeAddress(input) {
  const value = String(input || '').trim();
  if (/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(value)) {
    return base58ToHex(value) ? value : null;
  }
  if (/^(0x)?[0-9a-fA-F]{40,42}$/.test(value)) {
    const base58 = hexToBase58(value);
    return base58 || null;
  }
  return null;
}

function topicToAddress(topic) {
  if (!topic) return null;
  const clean = String(topic).replace(/^0x/i, '');
  if (clean.length < 40) return null;
  return hexToBase58(clean.slice(-40));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cacheGet(key, ttl) {
  const entry = requestCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > ttl) {
    requestCache.delete(key);
    return null;
  }
  return entry.value;
}

function cacheSet(key, value) {
  if (requestCache.size >= CACHE_LIMIT) {
    const oldestKey = requestCache.keys().next().value;
    requestCache.delete(oldestKey);
  }
  requestCache.set(key, { at: Date.now(), value });
}

async function tronRequest(network, path, options = {}) {
  const { method = 'GET', body, ttl = 30_000, timeoutMs = 20_000 } = options;
  const base = NETWORKS[network].base;
  const cacheKey = method === 'GET' ? `${network}:${path}` : null;
  if (cacheKey && ttl > 0) {
    const cached = cacheGet(cacheKey, ttl);
    if (cached !== null) return cached;
  }

  let lastError;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = { Accept: 'application/json' };
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (process.env.TRONGRID_API_KEY) {
        headers['TRON-PRO-API-KEY'] = process.env.TRONGRID_API_KEY;
      }
      const response = await fetch(`${base}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await response.text();
      let payload;
      try {
        payload = text ? JSON.parse(text) : {};
      } catch {
        payload = { raw: text };
      }

      if (response.status === 429 || response.status >= 500) {
        throw new TronApiError(
          payload?.message || `TronGrid 暂时不可用（HTTP ${response.status}）`,
          502,
          'UPSTREAM_RETRYABLE',
        );
      }
      if (!response.ok) {
        const message = response.status === 401 || response.status === 403
          ? 'TronGrid 拒绝访问，可能需要配置 TRONGRID_API_KEY'
          : payload?.message || `TronGrid 请求失败（HTTP ${response.status}）`;
        throw new TronApiError(message, 502, 'UPSTREAM_HTTP_ERROR');
      }
      if (payload?.success === false) {
        throw new TronApiError(payload?.error || payload?.message || '链上接口返回失败', 502, 'UPSTREAM_ERROR');
      }
      if (cacheKey && ttl > 0) cacheSet(cacheKey, payload);
      return payload;
    } catch (error) {
      lastError = error;
      const retryable = !(error instanceof TronApiError && error.code === 'UPSTREAM_HTTP_ERROR');
      if (!retryable || attempt === 3) break;
      await sleep(500 * (attempt + 1) + Math.floor(Math.random() * 250));
    } finally {
      clearTimeout(timer);
    }
  }

  if (lastError instanceof TronApiError) throw lastError;
  if (lastError?.name === 'AbortError') {
    throw new TronApiError('链上接口响应超时，请稍后重试', 504, 'UPSTREAM_TIMEOUT');
  }
  throw new TronApiError(
    `无法连接 TRON 节点：${lastError?.message || '未知网络错误'}`,
    502,
    'UPSTREAM_NETWORK_ERROR',
  );
}

function decodeAbiString(hex) {
  const clean = String(hex || '').replace(/^0x/i, '');
  if (!clean) return null;
  try {
    if (clean.length >= 128) {
      const offsetWords = Number.parseInt(clean.slice(0, 64), 16);
      const offset = offsetWords * 2;
      const length = Number.parseInt(clean.slice(offset, offset + 64), 16);
      if (Number.isFinite(length) && length >= 0 && length < 1000) {
        const start = offset + 64;
        const value = Buffer.from(clean.slice(start, start + length * 2), 'hex')
          .toString('utf8')
          .replace(/\0/g, '')
          .trim();
        if (value) return value;
      }
    }
    const bytes32 = Buffer.from(clean.slice(0, 64), 'hex')
      .toString('utf8')
      .replace(/\0/g, '')
      .trim();
    return bytes32 || null;
  } catch {
    return null;
  }
}

function decodeUint(hex) {
  const clean = String(hex || '').replace(/^0x/i, '');
  if (!clean) return null;
  try {
    return Number(BigInt(`0x${clean.slice(0, 64)}`));
  } catch {
    return null;
  }
}

export async function getTokenMetadata(network, contractAddress) {
  const contract = normalizeAddress(contractAddress);
  if (!contract) return { symbol: 'TOKEN', decimals: null, name: null };

  const known = KNOWN_TOKENS[network]?.[contract];
  if (known) return { contract, ...known };

  const cacheKey = `${network}:${contract}`;
  if (metadataCache.has(cacheKey)) return metadataCache.get(cacheKey);
  if (pendingMetadata.has(cacheKey)) return pendingMetadata.get(cacheKey);

  const pending = (async () => {
    const fallback = {
      contract,
      symbol: `${contract.slice(0, 4)}…${contract.slice(-4)}`,
      decimals: null,
      name: null,
    };
    const owner = base58ToHex(contract);
    const bodyFor = (selector) => ({
      owner_address: owner,
      contract_address: owner,
      function_selector: selector,
      parameter: '',
    });

    const [symbolResult, decimalsResult] = await Promise.allSettled([
      tronRequest(network, '/wallet/triggerconstantcontract', {
        method: 'POST',
        body: bodyFor('symbol()'),
        timeoutMs: 12_000,
      }),
      tronRequest(network, '/wallet/triggerconstantcontract', {
        method: 'POST',
        body: bodyFor('decimals()'),
        timeoutMs: 12_000,
      }),
    ]);

    if (symbolResult.status === 'fulfilled') {
      const hex = symbolResult.value?.constant_result?.[0];
      const symbol = decodeAbiString(hex);
      if (symbol) fallback.symbol = symbol.slice(0, 24);
    }
    if (decimalsResult.status === 'fulfilled') {
      const hex = decimalsResult.value?.constant_result?.[0];
      const decimals = decodeUint(hex);
      if (Number.isInteger(decimals) && decimals >= 0 && decimals <= 36) {
        fallback.decimals = decimals;
      }
    }
    metadataCache.set(cacheKey, fallback);
    setTimeout(() => metadataCache.delete(cacheKey), 60 * 60 * 1000).unref?.();
    return fallback;
  })();

  pendingMetadata.set(cacheKey, pending);
  try {
    return await pending;
  } finally {
    pendingMetadata.delete(cacheKey);
  }
}

async function getTrc10Metadata(network, assetId) {
  const id = normalizeTrc10Id(assetId);
  const fallback = {
    symbol: id ? `TRC10 #${id}` : 'TRC10',
    name: 'TRC10',
    decimals: null,
  };
  if (!id) return fallback;
  const cacheKey = `${network}:trc10:${id}`;
  if (metadataCache.has(cacheKey)) return metadataCache.get(cacheKey);

  const pending = (async () => {
    try {
      const payload = await tronRequest(network, `/v1/assets/${encodeURIComponent(id)}`);
      const asset = Array.isArray(payload.data) ? payload.data[0] : null;
      const precision = Number(asset?.precision);
      if (asset) {
        return {
          symbol: String(asset.abbr || asset.name || fallback.symbol).slice(0, 24),
          name: String(asset.name || asset.abbr || fallback.name).slice(0, 80),
          decimals: Number.isInteger(precision) && precision >= 0 && precision <= 36 ? precision : null,
        };
      }
    } catch {
      // The transfer itself remains useful without optional token metadata.
    }
    return fallback;
  })();

  metadataCache.set(cacheKey, pending);
  setTimeout(() => metadataCache.delete(cacheKey), 60 * 60 * 1000).unref?.();
  return pending;
}

async function enrichTransferMetadata(network, transfers) {
  const trc20Contracts = [...new Set(transfers.filter((t) => t.kind === 'trc20' && t.contract).map((t) => t.contract))].slice(0, 48);
  const trc10Ids = [...new Set(transfers.filter((t) => t.kind === 'trc10' && t.assetId).map((t) => t.assetId))].slice(0, 24);
  const [tokenEntries, assetEntries] = await Promise.all([
    Promise.all(trc20Contracts.map(async (contract) => [contract, await getTokenMetadata(network, contract)])),
    Promise.all(trc10Ids.map(async (assetId) => [assetId, await getTrc10Metadata(network, assetId)])),
  ]);
  const tokenMetadata = new Map(tokenEntries);
  const assetMetadata = new Map(assetEntries);

  for (const transfer of transfers) {
    if (transfer.kind === 'trc20') {
      const metadata = tokenMetadata.get(transfer.contract);
      if (metadata) {
        transfer.symbol = transfer.symbol || metadata.symbol;
        transfer.tokenName = transfer.tokenName || metadata.name;
        if (transfer.decimals === null && Number.isInteger(metadata.decimals)) transfer.decimals = metadata.decimals;
      }
    } else if (transfer.kind === 'trc10') {
      const metadata = assetMetadata.get(transfer.assetId);
      if (metadata) {
        if (!transfer.symbol || transfer.symbol.startsWith('TRC10 #')) transfer.symbol = metadata.symbol;
        if (!transfer.tokenName || transfer.tokenName === 'TRC10') transfer.tokenName = metadata.name;
        if (transfer.decimals === null && Number.isInteger(metadata.decimals)) transfer.decimals = metadata.decimals;
      }
    }
  }
}

function makeTrc20Transfer(item, address) {
  const from = normalizeAddress(item.from);
  const to = normalizeAddress(item.to);
  const contract = normalizeAddress(item.token_info?.address || item.contract_address);
  if (!from || !to || !contract || item.value === undefined) return null;
  const current = address ? normalizeAddress(address) : null;
  const direction = current === from ? 'out' : current === to ? 'in' : 'neutral';
  const decimals = item.token_info?.decimals;
  return {
    id: `${item.transaction_id}:${from}:${to}:${contract}:${item.value}`,
    txHash: item.transaction_id,
    timestamp: item.block_timestamp || null,
    blockNumber: item.block_number || null,
    kind: 'trc20',
    contract,
    assetId: null,
    symbol: item.token_info?.symbol || null,
    tokenName: item.token_info?.name || null,
    decimals: Number.isInteger(decimals) ? decimals : null,
    from,
    to,
    value: String(item.value),
    direction,
    status: 'SUCCESS',
    internal: false,
    origin: 'direct',
  };
}

function transactionSucceeded(transaction) {
  return !transaction.ret?.some((r) => r.contractRet && r.contractRet !== 'SUCCESS');
}

function makeTrxTransfer(transaction, contract, address) {
  const value = contract?.parameter?.value;
  const from = normalizeAddress(value?.owner_address);
  const to = normalizeAddress(value?.to_address);
  if (!from || !to || value?.amount === undefined) return null;
  if (!transactionSucceeded(transaction)) return null;
  const current = address ? normalizeAddress(address) : null;
  return {
    id: `${transaction.txID}:${from}:${to}:TRX:${value.amount}`,
    txHash: transaction.txID,
    timestamp: transaction.block_timestamp || null,
    blockNumber: transaction.blockNumber || null,
    kind: 'trx',
    contract: null,
    assetId: null,
    symbol: 'TRX',
    tokenName: 'TRON',
    decimals: 6,
    from,
    to,
    value: String(value.amount),
    direction: current === from ? 'out' : current === to ? 'in' : 'neutral',
    status: 'SUCCESS',
    internal: false,
    origin: 'direct',
  };
}

function normalizeTrc10Id(input) {
  const value = String(input ?? '').trim();
  if (!value) return '';
  const hex = value.replace(/^0x/i, '');
  if (/^[0-9a-fA-F]+$/.test(hex) && hex.length % 2 === 0) {
    const decoded = Buffer.from(hex, 'hex').toString('utf8').replace(/\0/g, '').trim();
    if (/^\d+$/.test(decoded)) return decoded;
  }
  return value;
}

function makeTrc10Transfer(transaction, contract, address) {
  const value = contract?.parameter?.value;
  const from = normalizeAddress(value?.owner_address);
  const to = normalizeAddress(value?.to_address);
  const assetId = normalizeTrc10Id(value?.asset_name ?? value?.asset_id);
  if (!from || !to || !assetId || value?.amount === undefined) return null;
  if (!transactionSucceeded(transaction)) return null;
  const current = address ? normalizeAddress(address) : null;
  return {
    id: `${transaction.txID}:${from}:${to}:TRC10:${assetId}:${value.amount}`,
    txHash: transaction.txID,
    timestamp: transaction.block_timestamp || null,
    blockNumber: transaction.blockNumber || null,
    kind: 'trc10',
    contract: null,
    assetId,
    symbol: null,
    tokenName: 'TRC10',
    decimals: null,
    from,
    to,
    value: String(value.amount),
    direction: current === from ? 'out' : current === to ? 'in' : 'neutral',
    status: 'SUCCESS',
    internal: false,
    origin: 'direct',
  };
}

function makeInternalTransfers(transaction, info, address) {
  const internalTransactions = info?.internal_transactions || transaction.internal_transactions || [];
  if (!Array.isArray(internalTransactions) || !transactionSucceeded(transaction)) return [];
  const current = address ? normalizeAddress(address) : null;
  const transfers = [];

  internalTransactions.forEach((item, internalIndex) => {
    if (!item || item.rejected === true) return;
    const from = normalizeAddress(item.caller_address);
    const to = normalizeAddress(item.transferTo_address || item.transfer_to_address);
    if (!from || !to) return;
    let values = item.callValueInfo || item.call_value_info;
    if (!Array.isArray(values) || !values.length) {
      if (item.callvalue !== undefined || item.call_value !== undefined) {
        values = [{
          callValue: item.callvalue ?? item.call_value,
          tokenId: item.tokenId ?? item.token_id,
        }];
      } else {
        values = [];
      }
    }

    values.forEach((call, callIndex) => {
      const rawValue = call?.callValue ?? call?.call_value ?? call?.value;
      if (rawValue === undefined || rawValue === null) return;
      const assetId = normalizeTrc10Id(call.tokenId ?? call.token_id);
      const kind = assetId ? 'trc10' : 'trx';
      transfers.push({
        id: `${transaction.txID}:internal:${item.hash || internalIndex}:${callIndex}`,
        txHash: transaction.txID,
        timestamp: transaction.block_timestamp || info?.blockTimeStamp || null,
        blockNumber: info?.blockNumber || transaction.blockNumber || null,
        kind,
        contract: null,
        assetId: assetId || null,
        symbol: kind === 'trx' ? 'TRX' : null,
        tokenName: kind === 'trx' ? 'TRON' : 'TRC10',
        decimals: kind === 'trx' ? 6 : null,
        from,
        to,
        value: String(rawValue),
        direction: current === from ? 'out' : current === to ? 'in' : 'neutral',
        status: 'SUCCESS',
        internal: true,
        origin: 'internal',
        internalHash: item.hash || null,
      });
    });
  });

  return transfers;
}

function readNextFingerprint(payload) {
  if (payload?.meta?.fingerprint) return String(payload.meta.fingerprint);
  const next = payload?.meta?.links?.next;
  if (!next) return '';
  try {
    return new URL(next).searchParams.get('fingerprint') || '';
  } catch {
    return '';
  }
}

async function getAccountHistoryPages(network, endpoint, safeLimit, maxPages) {
  const data = [];
  let fingerprint = '';
  let pages = 0;
  let hasMore = false;

  while (pages < maxPages) {
    const params = new URLSearchParams({
      limit: String(safeLimit),
      only_confirmed: 'true',
    });
    if (fingerprint) params.set('fingerprint', fingerprint);
    const payload = await tronRequest(network, `${endpoint}?${params.toString()}`, { ttl: 45_000 });
    const pageData = Array.isArray(payload.data) ? payload.data : [];
    data.push(...pageData);
    pages += 1;

    const nextLink = payload.meta?.links?.next;
    const nextFingerprint = readNextFingerprint(payload);
    const advancesFingerprint = Boolean(nextFingerprint && nextFingerprint !== fingerprint);
    hasMore = Boolean(nextLink || (advancesFingerprint && pageData.length === safeLimit));
    if (!hasMore || !nextFingerprint || !advancesFingerprint || pages >= maxPages) break;
    fingerprint = nextFingerprint;
  }

  return { data, pages, hasMore };
}

function matchesAssetFilter(transfer, asset) {
  if (asset === 'all') return true;
  if (asset === 'TRX') return transfer.kind === 'trx';
  if (asset === 'TRC10') return transfer.kind === 'trc10';
  if (typeof asset === 'string' && asset.startsWith('TRC10:')) {
    return transfer.kind === 'trc10' && transfer.assetId === asset.slice(6);
  }
  return transfer.kind === 'trc20' && transfer.contract === asset;
}

function coverageSummary(result) {
  if (result.status === 'rejected') return { status: 'error', pages: 0, records: 0, hasMore: false };
  if (result.value?.skipped) return { status: 'skipped', pages: 0, records: 0, hasMore: false };
  return {
    status: 'ok',
    pages: result.value?.pages || 0,
    records: result.value?.data?.length || 0,
    hasMore: Boolean(result.value?.hasMore),
  };
}

export async function getAddressTransfers(network, address, limit = 50, asset = 'all', options = {}) {
  const normalized = normalizeAddress(address);
  if (!normalized) throw new TronApiError('地址格式无效', 400, 'INVALID_ADDRESS');
  const safeLimit = Math.min(100, Math.max(10, Number(limit) || 50));
  const maxPages = Math.min(3, Math.max(1, Number(options.maxPages) || 1));
  const isTrc10Filter = asset === 'TRC10' || (typeof asset === 'string' && asset.startsWith('TRC10:'));
  const wantTrc20 = asset === 'all' || (asset !== 'TRX' && !isTrc10Filter);
  const wantTrx = asset === 'all' || asset === 'TRX' || isTrc10Filter;
  const skipped = Promise.resolve({ data: [], pages: 0, hasMore: false, skipped: true });
  const endpoint = `/v1/accounts/${normalized}/transactions`;

  const [trc20Result, trxResult] = await Promise.allSettled([
    wantTrc20
      ? getAccountHistoryPages(network, `${endpoint}/trc20`, safeLimit, maxPages)
      : skipped,
    wantTrx
      ? getAccountHistoryPages(network, endpoint, safeLimit, maxPages)
      : skipped,
  ]);

  const warnings = [];
  if (trc20Result.status === 'rejected') {
    warnings.push(`TRC20 记录读取失败：${trc20Result.reason.message}`);
  }
  if (trxResult.status === 'rejected') {
    warnings.push(`TRX/TRC10 记录读取失败：${trxResult.reason.message}`);
  }
  if (trc20Result.status === 'rejected' && trxResult.status === 'rejected') {
    throw new TronApiError('地址交易记录暂时无法读取，请稍后重试', 502, 'UPSTREAM_UNAVAILABLE');
  }

  let transfers = [];
  if (trc20Result.status === 'fulfilled') {
    for (const item of trc20Result.value?.data || []) {
      if (item.type && item.type !== 'Transfer') continue;
      const transfer = makeTrc20Transfer(item, normalized);
      if (transfer) transfers.push(transfer);
    }
  }
  if (trxResult.status === 'fulfilled') {
    for (const transaction of trxResult.value?.data || []) {
      for (const contract of transaction.raw_data?.contract || []) {
        if (contract.type === 'TransferContract') {
          const transfer = makeTrxTransfer(transaction, contract, normalized);
          if (transfer) transfers.push(transfer);
        } else if (contract.type === 'TransferAssetContract') {
          const transfer = makeTrc10Transfer(transaction, contract, normalized);
          if (transfer) transfers.push(transfer);
        }
      }
      transfers.push(...makeInternalTransfers(transaction, null, normalized));
    }
  }

  transfers = transfers.filter((transfer) => matchesAssetFilter(transfer, asset));
  await enrichTransferMetadata(network, transfers);
  transfers.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

  const coverage = {
    pageSize: safeLimit,
    maxPages,
    transactions: coverageSummary(trxResult),
    trc20: coverageSummary(trc20Result),
    internalTransfers: transfers.filter((item) => item.internal).length,
    trc10Transfers: transfers.filter((item) => item.kind === 'trc10').length,
  };
  coverage.hasMoreHistory = Boolean(coverage.transactions.hasMore || coverage.trc20.hasMore);
  coverage.historyLimited = coverage.hasMoreHistory
    && (coverage.transactions.pages >= maxPages || coverage.trc20.pages >= maxPages);

  return { transfers, warnings, coverage };
}

export async function getAddressOverview(network, address) {
  const normalized = normalizeAddress(address);
  if (!normalized) throw new TronApiError('地址格式无效', 400, 'INVALID_ADDRESS');

  const [accountResult, transferResult] = await Promise.allSettled([
    tronRequest(network, `/v1/accounts/${normalized}`, { ttl: 20_000 }),
    getAddressTransfers(network, normalized, 100, 'all', { maxPages: 2 }),
  ]);

  const warnings = [];
  let account = {};
  if (accountResult.status === 'fulfilled') {
    account = accountResult.value?.data?.[0] || {};
  } else {
    warnings.push(`账户余额读取失败：${accountResult.reason.message}`);
  }

  let transfers = [];
  let coverage = null;
  if (transferResult.status === 'fulfilled') {
    transfers = transferResult.value.transfers;
    coverage = transferResult.value.coverage;
    warnings.push(...transferResult.value.warnings);
  } else {
    warnings.push(transferResult.reason.message);
  }

  const rawTokenBalances = [];
  for (const entry of account.trc20 || []) {
    if (!entry || typeof entry !== 'object') continue;
    for (const [contract, rawBalance] of Object.entries(entry)) {
      try {
        if (BigInt(rawBalance) === 0n) continue;
      } catch {
        continue;
      }
      const validContract = normalizeAddress(contract);
      if (validContract) rawTokenBalances.push({ contract: validContract, value: String(rawBalance) });
    }
  }

  const tokens = await Promise.all(
    rawTokenBalances.slice(0, 12).map(async (item) => {
      const meta = await getTokenMetadata(network, item.contract).catch(() => ({
        symbol: 'TOKEN',
        decimals: null,
        name: null,
      }));
      return { ...item, ...meta };
    }),
  );

  return {
    network,
    address: normalized,
    balanceSun: String(account.balance || 0),
    createdAt: account.create_time || null,
    lastActiveAt: account.latest_opration_time || null,
    tokens,
    tokensTruncated: rawTokenBalances.length > tokens.length,
    transferCount: transfers.length,
    transfers,
    coverage,
    warnings: [...new Set(warnings)],
    scannedAt: Date.now(),
  };
}

function sunValue(value) {
  try {
    return BigInt(String(value ?? 0));
  } catch {
    return 0n;
  }
}

function normalizeStakeResource(value) {
  const type = String(value || 'BANDWIDTH').toUpperCase();
  if (type === 'ENERGY') return 'ENERGY';
  if (type === 'TRON_POWER') return 'TRON_POWER';
  if (type === 'BANDWIDTH') return 'BANDWIDTH';
  return 'OTHER';
}

export function summarizeRecoveryAccount(account, rewardPayload, options = {}) {
  const now = Number(options.now) || Date.now();
  const staked = { bandwidthSun: 0n, energySun: 0n, otherSun: 0n };

  for (const item of Array.isArray(account.frozenV2) ? account.frozenV2 : []) {
    if (!item) continue;
    const resource = normalizeStakeResource(item.type);
    // TRON_POWER is voting power derived from staked TRX, not an extra balance.
    if (resource === 'TRON_POWER') continue;
    const amount = sunValue(item.amount ?? item.frozen_amount);
    if (resource === 'ENERGY') staked.energySun += amount;
    else if (resource === 'BANDWIDTH') staked.bandwidthSun += amount;
    else staked.otherSun += amount;
  }
  const stakedTotal = staked.bandwidthSun + staked.energySun + staked.otherSun;

  const legacyBandwidth = (Array.isArray(account.frozen) ? account.frozen : [])
    .reduce((total, item) => total + sunValue(item?.frozen_balance), 0n);
  const legacyEnergy = sunValue(account.account_resource?.frozen_balance_for_energy?.frozen_balance);
  const legacyTotal = legacyBandwidth + legacyEnergy;

  const entries = [];
  let withdrawableSun = 0n;
  let pendingSun = 0n;
  for (const item of Array.isArray(account.unfrozenV2) ? account.unfrozenV2 : []) {
    if (!item) continue;
    const amount = sunValue(item.unfreeze_amount ?? item.amount);
    if (amount <= 0n) continue;
    const expireAt = Number(item.unfreeze_expire_time || item.expire_time || 0);
    const remainingMs = expireAt > now ? expireAt - now : 0;
    const status = expireAt && expireAt <= now ? 'withdrawable' : 'waiting';
    if (status === 'withdrawable') withdrawableSun += amount;
    else pendingSun += amount;
    entries.push({
      resource: normalizeStakeResource(item.type),
      amountSun: amount.toString(),
      expireAt: expireAt || null,
      remainingMs,
      status,
    });
  }
  entries.sort((a, b) => (a.expireAt || 0) - (b.expireAt || 0));

  const delegatedBandwidth = sunValue(account.delegated_frozenV2_balance_for_bandwidth)
    + sunValue(account.delegated_frozen_balance_for_bandwidth);
  const delegatedEnergy = sunValue(account.account_resource?.delegated_frozenV2_balance_for_energy)
    + sunValue(account.account_resource?.delegated_frozen_balance_for_energy);
  const delegatedTotal = delegatedBandwidth + delegatedEnergy;

  const rewardError = options.rewardError || null;
  const rewardOk = Boolean(rewardPayload) && !rewardError && !rewardPayload.Error;
  const rewardsSun = rewardOk
    ? sunValue(rewardPayload.reward ?? rewardPayload.rewardsInfo)
    : null;
  const warnings = [];
  if (rewardError || rewardPayload?.Error) {
    warnings.push(`待领取奖励读取失败：${rewardError || rewardPayload.Error}`);
  }

  const totalUnstakingSun = withdrawableSun + pendingSun;
  const hasStake = stakedTotal > 0n || legacyTotal > 0n || delegatedTotal > 0n;
  const hasClaimable = withdrawableSun > 0n || (rewardsSun !== null && rewardsSun > 0n);

  return {
    availableBalanceSun: sunValue(account.balance).toString(),
    activated: Object.keys(account).length > 0,
    staked: {
      bandwidthSun: staked.bandwidthSun.toString(),
      energySun: staked.energySun.toString(),
      otherSun: staked.otherSun.toString(),
      totalSun: stakedTotal.toString(),
    },
    unstaking: {
      withdrawableSun: withdrawableSun.toString(),
      pendingSun: pendingSun.toString(),
      totalSun: totalUnstakingSun.toString(),
      entries,
    },
    legacy: {
      bandwidthSun: legacyBandwidth.toString(),
      energySun: legacyEnergy.toString(),
      totalSun: legacyTotal.toString(),
    },
    delegatedOut: {
      bandwidthSun: delegatedBandwidth.toString(),
      energySun: delegatedEnergy.toString(),
      totalSun: delegatedTotal.toString(),
    },
    rewardsSun: rewardsSun === null ? null : rewardsSun.toString(),
    rewardStatus: rewardOk ? 'ok' : 'error',
    hasStake,
    hasClaimable,
    warnings,
    checkedAt: now,
  };
}

export async function getRecoveryStatus(network, address) {
  const normalized = normalizeAddress(address);
  if (!normalized) throw new TronApiError('地址格式无效', 400, 'INVALID_ADDRESS');

  const [accountResult, rewardResult] = await Promise.allSettled([
    tronRequest(network, '/wallet/getaccount', {
      method: 'POST',
      body: { address: normalized, visible: true },
      ttl: 15_000,
      timeoutMs: 20_000,
    }),
    tronRequest(network, '/wallet/getReward', {
      method: 'POST',
      body: { address: normalized, visible: true },
      ttl: 15_000,
      timeoutMs: 15_000,
    }),
  ]);

  if (accountResult.status === 'rejected') {
    throw new TronApiError(
      `质押账户状态读取失败：${accountResult.reason.message}`,
      502,
      'RECOVERY_ACCOUNT_UNAVAILABLE',
    );
  }
  const account = accountResult.value || {};
  if (account.Error) {
    throw new TronApiError(`质押账户状态读取失败：${account.Error}`, 502, 'RECOVERY_ACCOUNT_ERROR');
  }

  let rewardPayload = null;
  let rewardError = '';
  if (rewardResult.status === 'fulfilled' && !rewardResult.value?.Error) {
    rewardPayload = rewardResult.value;
  } else if (rewardResult.status === 'fulfilled') {
    rewardError = String(rewardResult.value.Error);
  } else {
    rewardError = rewardResult.reason.message;
  }

  return {
    network,
    address: normalized,
    ...summarizeRecoveryAccount(account, rewardPayload, { rewardError }),
    note: '仅汇总该地址自身的 Stake 2.0 质押、解冻申请、Stake 1.0 旧版冻结、对外委托和可领取奖励；不包含 TRC20/TRC10 合约锁仓、跨链桥、交易所余额或他人委托给该地址的资源。',
  };
}

function parseTransactionTransfers(network, transaction, info) {
  const transfers = [];
  const contracts = transaction.raw_data?.contract || [];
  const owner = normalizeAddress(contracts[0]?.parameter?.value?.owner_address);

  for (const log of info?.log || []) {
    const topics = log.topics || [];
    if (topics[0] !== TRANSFER_TOPIC || topics.length !== 3) continue;
    const from = topicToAddress(topics[1]);
    const to = topicToAddress(topics[2]);
    const contract = normalizeAddress(log.address);
    if (!from || !to || !contract) continue;
    const data = String(log.data || '').replace(/^0x/i, '');
    if (!/^[0-9a-fA-F]{64}/.test(data)) continue;
    const value = BigInt(`0x${data.slice(0, 64)}`).toString();
    transfers.push({
      id: `${transaction.txID}:${transfers.length}:${from}:${to}:${contract}`,
      txHash: transaction.txID,
      timestamp: info.blockTimeStamp || transaction.raw_data?.timestamp || null,
      blockNumber: info.blockNumber || null,
      kind: 'trc20',
      contract,
      assetId: null,
      symbol: null,
      tokenName: null,
      decimals: null,
      from,
      to,
      value,
      direction: 'neutral',
      status: 'SUCCESS',
      internal: false,
      origin: 'event',
    });
  }

  const transactionWithTime = {
    ...transaction,
    block_timestamp: info?.blockTimeStamp || transaction.raw_data?.timestamp,
  };
  for (const contract of contracts) {
    if (contract.type === 'TransferContract') {
      const transfer = makeTrxTransfer(transactionWithTime, contract, null);
      if (transfer) transfers.push(transfer);
    } else if (contract.type === 'TransferAssetContract') {
      const transfer = makeTrc10Transfer(transactionWithTime, contract, null);
      if (transfer) transfers.push(transfer);
    }
  }
  transfers.push(...makeInternalTransfers(transactionWithTime, info, null));

  return { transfers, owner };
}

export async function getTransaction(network, hash) {
  const txHash = String(hash || '').trim().replace(/^0x/i, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(txHash)) {
    throw new TronApiError('交易哈希应为 64 位十六进制字符', 400, 'INVALID_TX_HASH');
  }

  const [txResult, infoResult] = await Promise.allSettled([
    tronRequest(network, '/wallet/gettransactionbyid', {
      method: 'POST',
      body: { value: txHash },
      ttl: 60_000,
    }),
    tronRequest(network, '/wallet/gettransactioninfobyid', {
      method: 'POST',
      body: { value: txHash },
      ttl: 60_000,
    }),
  ]);

  if (txResult.status === 'rejected') throw txResult.reason;
  const transaction = txResult.value;
  if (!transaction?.txID && !transaction?.raw_data) {
    throw new TronApiError('未找到该交易，请确认哈希和网络是否正确', 404, 'TX_NOT_FOUND');
  }

  const info = infoResult.status === 'fulfilled' ? infoResult.value : null;
  const warnings = [];
  if (infoResult.status === 'rejected') warnings.push('交易回执读取失败，手续费和事件信息可能不完整');

  const { transfers, owner } = parseTransactionTransfers(network, transaction, info);
  const contracts = transaction.raw_data?.contract || [];
  const firstContract = contracts[0];
  const contractValue = firstContract?.parameter?.value;
  const calledContract = normalizeAddress(contractValue?.contract_address);

  await enrichTransferMetadata(network, transfers);

  const status = transaction.ret?.[0]?.contractRet
    || info?.receipt?.result
    || (info ? 'SUCCESS' : 'UNKNOWN');

  return {
    network,
    hash: transaction.txID || txHash,
    status,
    success: status === 'SUCCESS',
    blockNumber: info?.blockNumber || null,
    timestamp: info?.blockTimeStamp || transaction.raw_data?.timestamp || null,
    owner,
    calledContract,
    contractType: firstContract?.type || null,
    feeSun: String(info?.fee ?? transaction.ret?.[0]?.fee ?? 0),
    energyUsed: info?.receipt?.energy_usage_total || 0,
    netUsed: info?.receipt?.net_usage || 0,
    transfers,
    coverage: {
      internalTransfers: transfers.filter((item) => item.internal).length,
      trc10Transfers: transfers.filter((item) => item.kind === 'trc10').length,
      source: info ? 'transaction-and-receipt' : 'transaction-only',
    },
    warnings,
    explorerUrl: `${NETWORKS[network].explorer}/#/transaction/${txHash}`,
    scannedAt: Date.now(),
  };
}

export async function traceAddress(network, startAddress, options = {}) {
  const start = normalizeAddress(startAddress);
  if (!start) throw new TronApiError('起始地址格式无效', 400, 'INVALID_ADDRESS');

  const depth = Math.min(3, Math.max(1, Number(options.depth) || 1));
  const branch = Math.min(10, Math.max(1, Number(options.branch) || 5));
  const direction = options.direction === 'in' ? 'in' : 'out';
  const asset = options.asset && options.asset !== 'all' ? String(options.asset) : 'all';
  const maxAddresses = depth === 1 ? 10 : depth === 2 ? 12 : 14;

  const nodes = new Map([[start, { address: start, level: 0, isStart: true }]]);
  const edges = [];
  const queue = [{ address: start, level: 0 }];
  const queued = new Set([start]);
  const expanded = new Set();
  const warnings = [];
  let truncated = false;
  let historyLimitedAddresses = 0;

  const addNode = (address, level) => {
    if (!nodes.has(address)) {
      nodes.set(address, { address, level, isStart: false });
    }
    return nodes.get(address);
  };

  while (queue.length) {
    const current = queue.shift();
    if (expanded.has(current.address)) continue;
    if (current.level >= depth) continue;
    expanded.add(current.address);

    let result;
    try {
      result = await getAddressTransfers(network, current.address, 50, asset);
      warnings.push(...result.warnings);
      if (result.coverage?.historyLimited) historyLimitedAddresses += 1;
    } catch (error) {
      warnings.push(`${current.address}：${error.message}`);
      continue;
    }

    const candidates = result.transfers.filter((transfer) => {
      if (transfer.from === transfer.to) return false;
      if (direction === 'out' && transfer.from !== current.address) return false;
      if (direction === 'in' && transfer.to !== current.address) return false;
      return matchesAssetFilter(transfer, asset);
    });

    candidates.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    const selected = candidates.slice(0, branch);

    for (const transfer of selected) {
      const next = direction === 'out' ? transfer.to : transfer.from;
      const source = transfer.from;
      const target = transfer.to;
      const nextLevel = current.level + 1;
      addNode(source, source === current.address ? current.level : nextLevel);
      addNode(target, target === current.address ? current.level : nextLevel);

      edges.push({
        id: `edge:${transfer.id}:${edges.length}`,
        txHash: transfer.txHash,
        source,
        target,
        asset: transfer.kind,
        kind: transfer.kind,
        contract: transfer.contract,
        assetId: transfer.assetId || null,
        symbol: transfer.symbol || (transfer.kind === 'trx' ? 'TRX' : transfer.kind === 'trc10' ? `TRC10 #${transfer.assetId}` : 'TOKEN'),
        decimals: transfer.decimals,
        value: transfer.value,
        timestamp: transfer.timestamp,
        internal: Boolean(transfer.internal),
        origin: transfer.origin || 'direct',
      });

      if (nextLevel < depth && !queued.has(next) && !expanded.has(next)) {
        if (queued.size >= maxAddresses) {
          truncated = true;
        } else {
          queued.add(next);
          queue.push({ address: next, level: nextLevel });
        }
      }
    }

    if (queue.length) await sleep(120);
  }

  if (queue.length >= maxAddresses) truncated = true;

  return {
    network,
    start,
    direction,
    depth,
    branch,
    asset,
    nodes: [...nodes.values()],
    edges,
    scannedAddresses: expanded.size,
    truncated,
    coverage: {
      pageSize: 50,
      maxPages: 1,
      historyLimitedAddresses,
      note: '每个已扫描地址仅读取第一页近期普通交易和 TRC20 记录；内部转账仅包含节点响应中已返回的部分。',
    },
    warnings: [...new Set(warnings)],
    note: '基于各地址最近的已确认 TRX/TRC10 直接转账、TRC20 Transfer 记录，以及接口已返回的合约内部 TRX/TRC10 转账；不包含完整历史、所有内部调用、跨链桥、交易所内部账本或现实身份归因。',
    generatedAt: Date.now(),
  };
}
