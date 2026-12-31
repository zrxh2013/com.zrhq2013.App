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
    symbol: item.token_info?.symbol || null,
    tokenName: item.token_info?.name || null,
    decimals: Number.isInteger(decimals) ? decimals : null,
    from,
    to,
    value: String(item.value),
    direction,
    status: 'SUCCESS',
  };
}

function makeTrxTransfer(transaction, contract, address) {
  const value = contract?.parameter?.value;
  const from = normalizeAddress(value?.owner_address);
  const to = normalizeAddress(value?.to_address);
  if (!from || !to || value?.amount === undefined) return null;
  if (transaction.ret?.some((r) => r.contractRet && r.contractRet !== 'SUCCESS')) return null;
  const current = address ? normalizeAddress(address) : null;
  return {
    id: `${transaction.txID}:${from}:${to}:TRX:${value.amount}`,
    txHash: transaction.txID,
    timestamp: transaction.block_timestamp || null,
    blockNumber: transaction.blockNumber || null,
    kind: 'trx',
    contract: null,
    symbol: 'TRX',
    tokenName: 'TRON',
    decimals: 6,
    from,
    to,
    value: String(value.amount),
    direction: current === from ? 'out' : current === to ? 'in' : 'neutral',
    status: 'SUCCESS',
  };
}

export async function getAddressTransfers(network, address, limit = 50, asset = 'all') {
  const normalized = normalizeAddress(address);
  if (!normalized) throw new TronApiError('地址格式无效', 400, 'INVALID_ADDRESS');
  const safeLimit = Math.min(100, Math.max(10, Number(limit) || 50));
  const wantTrc20 = asset !== 'TRX';
  const wantTrx = asset === 'all' || asset === 'TRX';
  const emptyResult = Promise.resolve({ data: [] });

  const [trc20Result, trxResult] = await Promise.allSettled([
    wantTrc20
      ? tronRequest(
        network,
        `/v1/accounts/${normalized}/transactions/trc20?limit=${safeLimit}&only_confirmed=true`,
        { ttl: 45_000 },
      )
      : emptyResult,
    wantTrx
      ? tronRequest(
        network,
        `/v1/accounts/${normalized}/transactions?limit=${safeLimit}&only_confirmed=true`,
        { ttl: 45_000 },
      )
      : emptyResult,
  ]);

  const warnings = [];
  if (trc20Result.status === 'rejected') {
    warnings.push(`TRC20 记录读取失败：${trc20Result.reason.message}`);
  }
  if (trxResult.status === 'rejected') {
    warnings.push(`TRX 记录读取失败：${trxResult.reason.message}`);
  }
  if (trc20Result.status === 'rejected' && trxResult.status === 'rejected') {
    throw new TronApiError('地址交易记录暂时无法读取，请稍后重试', 502, 'UPSTREAM_UNAVAILABLE');
  }

  const transfers = [];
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
        if (contract.type !== 'TransferContract') continue;
        const transfer = makeTrxTransfer(transaction, contract, normalized);
        if (transfer) transfers.push(transfer);
      }
    }
  }

  const missingMetadata = [...new Set(
    transfers
      .filter((item) => item.kind === 'trc20' && (!item.symbol || item.decimals === null))
      .map((item) => item.contract),
  )];
  if (missingMetadata.length) {
    const metadata = await Promise.all(
      missingMetadata.slice(0, 12).map((contract) => getTokenMetadata(network, contract)),
    );
    const byContract = new Map(metadata.map((item) => [item.contract, item]));
    for (const transfer of transfers) {
      const meta = byContract.get(transfer.contract);
      if (!meta) continue;
      transfer.symbol = transfer.symbol || meta.symbol;
      if (transfer.decimals === null) transfer.decimals = meta.decimals;
      transfer.tokenName = transfer.tokenName || meta.name;
    }
  }

  transfers.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  return { transfers, warnings };
}

export async function getAddressOverview(network, address) {
  const normalized = normalizeAddress(address);
  if (!normalized) throw new TronApiError('地址格式无效', 400, 'INVALID_ADDRESS');

  const [accountResult, transferResult] = await Promise.allSettled([
    tronRequest(network, `/v1/accounts/${normalized}`, { ttl: 20_000 }),
    getAddressTransfers(network, normalized, 50),
  ]);

  const warnings = [];
  let account = {};
  if (accountResult.status === 'fulfilled') {
    account = accountResult.value?.data?.[0] || {};
  } else {
    warnings.push(`账户余额读取失败：${accountResult.reason.message}`);
  }

  let transfers = [];
  if (transferResult.status === 'fulfilled') {
    transfers = transferResult.value.transfers;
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
    warnings: [...new Set(warnings)],
    scannedAt: Date.now(),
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
      symbol: null,
      tokenName: null,
      decimals: null,
      from,
      to,
      value,
      direction: 'neutral',
      status: 'SUCCESS',
    });
  }

  for (const contract of contracts) {
    if (contract.type !== 'TransferContract') continue;
    const transfer = makeTrxTransfer(
      { ...transaction, block_timestamp: info?.blockTimeStamp || transaction.raw_data?.timestamp },
      contract,
      null,
    );
    if (transfer) transfers.push(transfer);
  }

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

  const missingMetadata = [...new Set(
    transfers.filter((item) => item.kind === 'trc20').map((item) => item.contract),
  )];
  const metadata = await Promise.all(
    missingMetadata.map((contract) => getTokenMetadata(network, contract).catch(() => null)),
  );
  const byContract = new Map(metadata.filter(Boolean).map((item) => [item.contract, item]));
  for (const transfer of transfers) {
    const meta = byContract.get(transfer.contract);
    if (!meta) continue;
    transfer.symbol = meta.symbol;
    transfer.decimals = meta.decimals;
    transfer.tokenName = meta.name;
  }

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
    } catch (error) {
      warnings.push(`${current.address}：${error.message}`);
      continue;
    }

    const candidates = result.transfers.filter((transfer) => {
      if (transfer.from === transfer.to) return false;
      if (direction === 'out' && transfer.from !== current.address) return false;
      if (direction === 'in' && transfer.to !== current.address) return false;
      if (asset === 'TRX') return transfer.kind === 'trx';
      if (asset !== 'all') return transfer.contract === asset;
      return true;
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
        contract: transfer.contract,
        symbol: transfer.symbol || (transfer.kind === 'trx' ? 'TRX' : 'TOKEN'),
        decimals: transfer.decimals,
        value: transfer.value,
        timestamp: transfer.timestamp,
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
    warnings: [...new Set(warnings)],
    note: '仅基于各地址最近的已确认 TRX 直接转账与 TRC20 Transfer 记录，不包含完整历史、内部交易和交易所内部账本。',
    generatedAt: Date.now(),
  };
}
