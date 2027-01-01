import {
  findObservedPaths,
  isValidTargetAddress,
  edgeBelongsToPath,
  pathContainsAddress,
} from './paths.js?v=5';
import {
  MARKER_LABELS,
  MARKER_STORAGE_KEY,
  normalizeTxHash,
  transferFingerprint,
  findAmountMarker,
  markerLabel,
  markerTitle,
  sanitizeStoredMarkers,
} from './markers.js?v=5';

const SAMPLE_TX = 'dbd2203398edee62735faaad2e645e34d70766e5a868b7ae0ba9f0b055c19e3d';
const SAMPLE_ADDRESS = 'TLp8x6sganBk6769sigG2B5mfkcUFpX8Ma';
const EXPLORERS = {
  mainnet: 'https://tronscan.org',
  nile: 'https://nile.tronscan.org',
};

const $ = (id) => document.getElementById(id);

const state = {
  network: 'mainnet',
  kind: null,
  address: null,
  tx: null,
  overview: null,
  recovery: null,
  trace: null,
  graphData: null,
  pathAnalysis: null,
  activePathIndex: 0,
  selectedAddress: null,
  tableTransfers: [],
  tableIsAddressView: true,
  tableLimit: 20,
  markers: readStoredMarkers(),
  markerCandidates: [],
  markerSelectedKey: '',
  markerLookupSeq: 0,
  requestSeq: 0,
  lastQuery: '',
  filters: {
    direction: 'out',
    depth: 1,
    branch: 5,
    asset: 'all',
  },
};

let toastTimer = null;

function escapeHtml(value) {
  const map = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;',
  };
  return String(value ?? '').replace(/[&<>"']/g, (char) => map[char]);
}

function shortAddress(address) {
  if (!address) return '—';
  if (address.length <= 18) return address;
  return `${address.slice(0, 7)}…${address.slice(-7)}`;
}

function shortHash(hash) {
  if (!hash) return '—';
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`;
}

function splitAmount(rawValue, decimals) {
  const raw = String(rawValue ?? '0');
  if (decimals === null || decimals === undefined) {
    return { whole: raw, fraction: '', exact: raw, grouped: raw };
  }
  try {
    let negative = false;
    let value = BigInt(raw);
    if (value < 0n) {
      negative = true;
      value = -value;
    }
    const base = 10n ** BigInt(decimals);
    let whole = (value / base).toString();
    let fraction = (value % base).toString().padStart(decimals, '0').replace(/0+$/, '');
    if (decimals === 0) fraction = '';
    const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const prefix = negative ? '-' : '';
    return {
      whole,
      fraction,
      grouped,
      exact: `${prefix}${grouped}${fraction ? `.${fraction}` : ''}`,
    };
  } catch {
    return { whole: raw, fraction: '', exact: raw, grouped: raw };
  }
}

function formatAmount(rawValue, decimals) {
  return splitAmount(rawValue, decimals).exact;
}

function formatCompact(rawValue, decimals) {
  const parts = splitAmount(rawValue, decimals);
  if (decimals === null || decimals === undefined) {
    return parts.whole.length > 12 ? `${parts.whole.slice(0, 8)}…` : parts.whole;
  }
  const numeric = Number(`${parts.whole}.${parts.fraction || '0'}`);
  if (!Number.isFinite(numeric)) return `${parts.whole.slice(0, 10)}…`;
  if (numeric >= 1_000_000_000) return `${(numeric / 1_000_000_000).toFixed(2)}B`;
  if (numeric >= 1_000_000) return `${(numeric / 1_000_000).toFixed(2)}M`;
  if (numeric >= 10_000) return `${(numeric / 1_000).toFixed(1)}K`;
  if (numeric >= 100) return numeric.toFixed(1);
  if (numeric >= 1) return numeric.toFixed(2).replace(/\.?0+$/, '');
  if (numeric > 0) return numeric.toPrecision(3).replace(/0+$/, '').replace(/\.$/, '');
  return '0';
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function dateParts(timestamp) {
  if (!timestamp) return null;
  const date = new Date(Number(timestamp));
  if (Number.isNaN(date.getTime())) return null;
  return {
    full: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`,
    table: `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`,
    summary: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`,
  };
}

function txUrl(hash) {
  return `${EXPLORERS[state.network]}/#/transaction/${encodeURIComponent(hash || '')}`;
}

function addressUrl(address) {
  return `${EXPLORERS[state.network]}/#/address/${encodeURIComponent(address || '')}`;
}

function showToast(message) {
  const toast = $('toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 2200);
}

async function copyText(text, successMessage = '已复制') {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      textarea.remove();
    }
    showToast(successMessage);
  } catch {
    showToast('复制失败，请手动选择文本');
  }
}

async function apiFetch(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 180_000);
  try {
    const response = await fetch(path, {
      ...options,
      headers: {
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data?.error?.message || `请求失败（HTTP ${response.status}）`);
    }
    return data;
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('请求超时。公共节点可能繁忙，请稍后重试，或在服务端配置 TRONGRID_API_KEY。');
    }
    if (error instanceof TypeError) {
      throw new Error('无法连接应用后端，请确认服务已启动。');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function setView(view) {
  $('emptyState').hidden = view !== 'empty';
  $('loadingState').hidden = view !== 'loading';
  $('errorState').hidden = view !== 'error';
  $('results').hidden = view !== 'results';
  document.body.classList.toggle('has-results', view === 'results');
}

function setSearchBusy(busy) {
  $('searchBtn').disabled = busy;
  $('searchBtn').querySelector('span').textContent = busy ? '读取中' : '开始追踪';
}

function showLoading(title, text) {
  $('loadingTitle').textContent = title;
  $('loadingText').textContent = text;
  setView('loading');
}

function showError(message) {
  $('errorMessage').textContent = message;
  setView('error');
}

function updateNetworkButtons() {
  document.querySelectorAll('[data-network]').forEach((button) => {
    const active = button.dataset.network === state.network;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  updateMarkerCounts();
}

function readStoredMarkers() {
  try {
    if (typeof localStorage === 'undefined') return [];
    return sanitizeStoredMarkers(JSON.parse(localStorage.getItem(MARKER_STORAGE_KEY) || '[]'));
  } catch {
    return [];
  }
}

function persistMarkers() {
  try {
    if (typeof localStorage === 'undefined') throw new Error('localStorage unavailable');
    localStorage.setItem(MARKER_STORAGE_KEY, JSON.stringify(state.markers));
    return true;
  } catch {
    showToast('浏览器未允许本地存储，标记仅在当前页面有效');
    return false;
  }
}

function networkMarkers() {
  return state.markers
    .filter((marker) => marker.network === state.network)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

function amountMarkerFor(transfer) {
  return findAmountMarker(state.markers, state.network, transfer);
}

function markerBadgeHtml(marker) {
  if (!marker) return '';
  const label = markerLabel(marker);
  return `<span class="amount-marker-badge marker-${escapeHtml(marker.label)}" title="${escapeHtml(markerTitle(marker))}">${escapeHtml(label)}</span>`;
}

function updateMarkerCounts() {
  const count = networkMarkers().length;
  const countNode = $('markerCount');
  if (countNode) countNode.textContent = String(count);
  const libraryCount = $('markerLibraryCount');
  if (libraryCount) libraryCount.textContent = `${count} 条`;
}

function markerCandidateText(transfer) {
  const amount = formatAmount(transfer.value, transfer.decimals);
  const symbol = assetSymbol(transfer);
  return `${amount} ${symbol} · ${shortAddress(transfer.from || transfer.source)} → ${shortAddress(transfer.to || transfer.target)}`;
}

function setMarkerLookupStatus(message, isError = false) {
  const node = $('markerLookupStatus');
  node.textContent = message;
  node.classList.toggle('is-error', isError);
}

function resetMarkerEditor() {
  state.markerSelectedKey = '';
  $('markerCandidateArea').hidden = true;
  $('markerEditForm').hidden = true;
  $('markerTransferSelect').innerHTML = '';
  $('markerTransferSummary').innerHTML = '';
  $('markerLabelSelect').value = 'review';
  $('markerNoteInput').value = '';
  $('markerNoteCount').textContent = '0 / 500';
  $('markerSaveStatus').textContent = '';
  $('deleteMarkerBtn').hidden = true;
}

function openMarkerDialog(options = {}) {
  const dialog = $('markerDialog');
  state.markerLookupSeq += 1;
  resetMarkerEditor();
  $('loadMarkerTxBtn').disabled = false;
  $('loadMarkerTxBtn').textContent = '读取交易金额';
  renderMarkerLibrary();

  const currentHash = state.kind === 'tx' ? normalizeTxHash(state.tx?.hash) : '';
  const hash = normalizeTxHash(options.txHash || currentHash);
  $('markerTxHash').value = hash;

  if (options.transfer) {
    const candidates = [options.transfer];
    state.markerCandidates = candidates;
    $('markerTxHash').value = normalizeTxHash(options.transfer.txHash || options.transfer.hash);
    renderMarkerCandidates(transferFingerprint(options.transfer));
  } else {
    state.markerCandidates = [];
    setMarkerLookupStatus(hash ? '点击“读取交易金额”载入该交易中的转账。' : '输入交易哈希，或从下方流水记录直接选择一笔金额。');
  }

  if (!dialog.open) dialog.showModal();
  if (!options.transfer) $('markerTxHash').focus();
}

function closeMarkerDialog() {
  state.markerLookupSeq += 1;
  $('markerDialog').close();
}

function renderMarkerCandidates(preferredKey = '') {
  const select = $('markerTransferSelect');
  const seen = new Set();
  state.markerCandidates = state.markerCandidates.filter((transfer) => {
    const key = transferFingerprint(transfer);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  if (!state.markerCandidates.length) {
    resetMarkerEditor();
    setMarkerLookupStatus('该交易中没有可标记的 TRX 或 TRC20 转账。', true);
    return;
  }

  select.innerHTML = state.markerCandidates.map((transfer) => {
    const key = transferFingerprint(transfer);
    return `<option value="${escapeHtml(key)}">${escapeHtml(markerCandidateText(transfer))}</option>`;
  }).join('');
  $('markerCandidateArea').hidden = false;
  const selected = state.markerCandidates.find((transfer) => transferFingerprint(transfer) === preferredKey)
    || state.markerCandidates[0];
  select.value = transferFingerprint(selected);
  selectMarkerCandidate(select.value);
}

function selectMarkerCandidate(key) {
  const transfer = state.markerCandidates.find((item) => transferFingerprint(item) === key);
  if (!transfer) return;
  state.markerSelectedKey = key;
  const marker = amountMarkerFor(transfer);
  const from = transfer.from || transfer.source;
  const to = transfer.to || transfer.target;
  const symbol = assetSymbol(transfer);
  const time = dateParts(transfer.timestamp)?.full || '时间未知';

  $('markerTransferSummary').innerHTML = `
    <div><strong>${escapeHtml(formatAmount(transfer.value, transfer.decimals))} ${escapeHtml(symbol)}</strong><span>${escapeHtml(time)}</span></div>
    <p title="${escapeHtml(from)}">从 ${escapeHtml(from || '—')}</p>
    <p title="${escapeHtml(to)}">至 ${escapeHtml(to || '—')}</p>
    <p class="marker-summary-hash">TX ${escapeHtml(normalizeTxHash(transfer.txHash || transfer.hash))}</p>
  `;
  $('markerEditForm').hidden = false;
  $('markerLabelSelect').value = marker?.label || 'review';
  $('markerNoteInput').value = marker?.note || '';
  $('markerNoteCount').textContent = `${$('markerNoteInput').value.length} / 500`;
  $('deleteMarkerBtn').hidden = !marker;
  $('markerSaveStatus').textContent = marker ? '已存在本机标记，保存将更新。' : '';
  $('markerSaveStatus').classList.remove('is-error');
}

async function lookupMarkerTransaction() {
  const hash = normalizeTxHash($('markerTxHash').value);
  if (!hash) {
    setMarkerLookupStatus('请输入有效的 64 位交易哈希。', true);
    $('markerTxHash').focus();
    return;
  }

  const requestSeq = ++state.markerLookupSeq;
  state.markerCandidates = [];
  resetMarkerEditor();
  const button = $('loadMarkerTxBtn');
  button.disabled = true;
  button.textContent = '读取中…';
  setMarkerLookupStatus('正在读取交易中的 TRX 与 TRC20 转账…');

  try {
    let transaction;
    if (state.kind === 'tx' && normalizeTxHash(state.tx?.hash) === hash) {
      transaction = state.tx;
    } else {
      const payload = await apiFetch(`/api/tx/${hash}?network=${encodeURIComponent(state.network)}`);
      transaction = payload?.tx || payload?.data || payload;
    }
    if (requestSeq !== state.markerLookupSeq || !$('markerDialog').open) return;
    const transfers = Array.isArray(transaction?.transfers) ? transaction.transfers : [];
    state.markerCandidates = transfers;
    setMarkerLookupStatus(`读取到 ${transfers.length} 条转账记录，请选择要标记的金额。`);
    renderMarkerCandidates();
  } catch (error) {
    if (requestSeq !== state.markerLookupSeq) return;
    resetMarkerEditor();

    const knownTransfers = new Map();
    [
      ...(state.graphData?.edges || []),
      ...currentTransfers(),
      ...(state.tx?.transfers || []),
    ].forEach((transfer) => {
      if (!transfer || normalizeTxHash(transfer.txHash || transfer.hash) !== hash) return;
      const key = transferFingerprint(transfer);
      if (key && !knownTransfers.has(key)) knownTransfers.set(key, transfer);
    });

    if (knownTransfers.size) {
      state.markerCandidates = [...knownTransfers.values()];
      const reason = error.message || '链上重新读取失败';
      setMarkerLookupStatus(
        `${reason}。以下是当前页面已经加载的 ${knownTransfers.size} 条记录，可先标记；这些记录不一定包含该交易的全部转账。`,
        true,
      );
      renderMarkerCandidates();
    } else {
      setMarkerLookupStatus(error.message || '交易读取失败，请稍后重试。', true);
    }
  } finally {
    if (requestSeq === state.markerLookupSeq) {
      button.disabled = false;
      button.textContent = '读取交易金额';
    }
  }
}

function saveAmountMarker(event) {
  event.preventDefault();
  const transfer = state.markerCandidates.find((item) => transferFingerprint(item) === state.markerSelectedKey);
  if (!transfer) {
    $('markerSaveStatus').textContent = '请先选择一笔转账。';
    $('markerSaveStatus').classList.add('is-error');
    return;
  }

  const label = $('markerLabelSelect').value;
  const note = $('markerNoteInput').value.trim().slice(0, 500);
  if (!Object.hasOwn(MARKER_LABELS, label)) return;
  if (label === 'none' && !note) {
    $('markerSaveStatus').textContent = '“仅备注”模式需要填写备注。';
    $('markerSaveStatus').classList.add('is-error');
    $('markerNoteInput').focus();
    return;
  }

  const key = transferFingerprint(transfer);
  const existing = state.markers.find((marker) => marker.network === state.network && marker.key === key);
  const now = new Date().toISOString();
  const record = {
    key,
    network: state.network,
    txHash: normalizeTxHash(transfer.txHash || transfer.hash),
    from: String(transfer.from || transfer.source || ''),
    to: String(transfer.to || transfer.target || ''),
    contract: String(transfer.contract || ''),
    assetId: transfer.assetId ? String(transfer.assetId) : null,
    kind: String(transfer.kind || ''),
    symbol: String(assetSymbol(transfer)),
    decimals: transfer.decimals ?? null,
    value: String(transfer.value ?? '0'),
    timestamp: transfer.timestamp ?? null,
    label,
    note,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  if (existing) Object.assign(existing, record);
  else state.markers.push(record);
  persistMarkers();
  refreshMarkerViews();
  selectMarkerCandidate(key);
  $('markerSaveStatus').textContent = '已保存到当前浏览器。';
  $('markerSaveStatus').classList.remove('is-error');
  showToast('金额标记已保存到本机');
}

function deleteAmountMarker(key) {
  const index = state.markers.findIndex((marker) => marker.network === state.network && marker.key === key);
  if (index < 0) return;
  state.markers.splice(index, 1);
  persistMarkers();
  refreshMarkerViews();
  if (state.markerSelectedKey === key) selectMarkerCandidate(key);
  $('markerSaveStatus').textContent = '标记已从本机删除。';
  $('markerSaveStatus').classList.remove('is-error');
  showToast('本机金额标记已删除');
}

function editAmountMarker(key) {
  const marker = networkMarkers().find((item) => item.key === key);
  if (!marker) return;
  state.markerCandidates = [marker];
  $('markerTxHash').value = marker.txHash;
  renderMarkerCandidates(key);
  $('markerEditForm').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function renderMarkerLibrary() {
  const list = $('markerLibraryList');
  if (!list) return;
  const markers = networkMarkers();
  updateMarkerCounts();
  if (!markers.length) {
    list.innerHTML = '<p class="marker-library-empty">尚无本机标记。读取交易或点击流水、路径中的“标记”按钮开始。</p>';
    return;
  }

  list.innerHTML = markers.map((marker) => `
    <article class="marker-library-item">
      <button class="marker-library-main" type="button" data-marker-edit-key="${escapeHtml(marker.key)}">
        <span class="marker-library-top">
          ${markerBadgeHtml(marker)}
          <strong>${escapeHtml(formatAmount(marker.value, marker.decimals))} ${escapeHtml(marker.symbol || 'TOKEN')}</strong>
          <small>${escapeHtml(shortHash(marker.txHash))}</small>
        </span>
        <span class="marker-library-addresses">${escapeHtml(shortAddress(marker.from))} → ${escapeHtml(shortAddress(marker.to))}</span>
        ${marker.note ? `<span class="marker-library-note">${escapeHtml(marker.note)}</span>` : ''}
      </button>
      <button class="marker-library-delete" type="button" data-marker-delete-key="${escapeHtml(marker.key)}" aria-label="删除该本机标记">删除</button>
    </article>
  `).join('');
}

function refreshMarkerViews() {
  updateMarkerCounts();
  renderMarkerLibrary();
  if (state.kind) renderTablePage();
  if (state.graphData) renderGraph(state.graphData, state.graphData.direction || state.filters.direction);
  if (state.pathAnalysis) renderPathResults();
}

function updateQueryUrl(query) {
  const url = new URL(window.location.href);
  if (query) url.searchParams.set('q', query);
  else url.searchParams.delete('q');
  url.searchParams.set('network', state.network);
  window.history.replaceState(null, '', url);
}

function detectQuery(query) {
  const value = query.trim();
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(value)) return 'tx';
  return 'address';
}

async function runQuery(query) {
  const value = String(query || '').trim();
  if (!value) {
    showToast('请输入交易哈希或 TRON 地址');
    $('searchInput').focus();
    return;
  }
  state.lastQuery = value;
  $('searchInput').value = value;
  updateQueryUrl(value);
  if (detectQuery(value) === 'tx') {
    await loadTransaction(value.replace(/^0x/i, ''));
  } else {
    await loadAddress(value);
  }
}

async function loadTransaction(hash) {
  const seq = ++state.requestSeq;
  state.kind = 'tx';
  state.tx = null;
  state.overview = null;
  state.recovery = null;
  state.address = null;
  state.trace = null;
  state.graphData = null;
  state.pathAnalysis = null;
  state.activePathIndex = 0;
  state.selectedAddress = null;
  setSearchBusy(true);
  showLoading('正在解析交易', '读取交易回执、Transfer 事件与代币信息，请稍候…');

  try {
    const tx = await apiFetch(`/api/tx/${encodeURIComponent(hash)}?network=${state.network}`);
    if (seq !== state.requestSeq) return;
    state.tx = tx;
    renderTransaction(tx);
    setView('results');
  } catch (error) {
    if (seq !== state.requestSeq) return;
    showError(error.message);
  } finally {
    if (seq === state.requestSeq) setSearchBusy(false);
  }
}

async function loadAddress(address, options = {}) {
  const seq = ++state.requestSeq;
  state.kind = 'address';
  state.address = address;
  state.tx = null;
  state.overview = null;
  state.recovery = null;
  state.trace = null;
  state.graphData = null;
  state.pathAnalysis = null;
  state.activePathIndex = 0;
  state.selectedAddress = null;
  state.filters = {
    direction: options.direction === 'in' ? 'in' : 'out',
    depth: options.depth || 1,
    branch: options.branch || 5,
    asset: options.asset || 'all',
  };
  setSearchBusy(true);
  showLoading('正在扫描地址', '读取 TRX 余额、TRC20 持仓和最近转账记录，请稍候…');

  try {
    const overview = await apiFetch(
      `/api/address/${encodeURIComponent(address)}?network=${state.network}`,
    );
    if (seq !== state.requestSeq) return;
    state.overview = overview;
    renderAddress(overview);
    setView('results');
    setSearchBusy(false);
    await runTrace(seq);
  } catch (error) {
    if (seq !== state.requestSeq) return;
    setSearchBusy(false);
    showError(error.message);
  }
}

function renderSummary(cards) {
  $('summaryGrid').innerHTML = cards.map((card) => `
    <article class="stat-card">
      <span class="stat-label">${escapeHtml(card.label)}</span>
      <strong class="stat-value ${escapeHtml(card.className || '')}" title="${escapeHtml(card.value)}">${escapeHtml(card.value)}</strong>
      <span class="stat-sub" title="${escapeHtml(card.sub || '')}">${escapeHtml(card.sub || '')}</span>
    </article>
  `).join('');
}

function renderTransaction(tx) {
  const date = dateParts(tx.timestamp);
  renderSummary([
    {
      label: '交易状态',
      value: tx.success ? '执行成功' : tx.status || '未知',
      sub: date ? date.full : '已上链',
      className: tx.success ? 'is-success' : '',
    },
    {
      label: '区块高度',
      value: tx.blockNumber ? `#${tx.blockNumber.toLocaleString('en-US')}` : '—',
      sub: tx.contractType || '合约交易',
      className: 'is-small',
    },
    {
      label: '交易手续费',
      value: `${formatAmount(tx.feeSun, 6)} TRX`,
      sub: `能量 ${tx.energyUsed || 0} · 带宽 ${tx.netUsed || 0}`,
      className: 'is-small',
    },
    {
      label: '资产转移',
      value: `${tx.transfers.length} 笔`,
      sub: tx.owner ? `发起方 ${shortAddress(tx.owner)}` : '未识别发起方',
    },
  ]);

  $('addressPanel').hidden = true;
  $('recoveryPanel').hidden = true;
  $('traceControls').hidden = true;
  $('pathTools').hidden = false;
  $('pathResults').hidden = true;
  $('clearPathBtn').hidden = true;
  $('nodeInspector').hidden = true;
  $('explorerLink').href = tx.explorerUrl || txUrl(tx.hash);
  $('explorerLink').hidden = false;
  $('graphSubtitle').textContent = `交易内资产转移 · ${tx.transfers.length} 笔记录`;
  $('graphNote').textContent = '此图展示该交易的 TRX/TRC10 直接转账、TRC20 事件及节点回执中已返回的内部转账；并非所有合约调用的完整资金展开。';
  $('traceMeta').textContent = '';
  $('tableTitle').textContent = '交易资产转移';
  $('tableCoverage').textContent = `按交易与回执解析；识别到 ${tx.coverage?.trc10Transfers || 0} 条 TRC10、${tx.coverage?.internalTransfers || 0} 条内部记录，未返回的内部调用仍可能遗漏。`;
  $('recordCount').textContent = `${tx.transfers.length} 条`;
  renderTable(tx.transfers, false);
  renderWarnings(tx.warnings);

  const graph = transactionGraph(tx);
  state.graphData = graph;
  renderGraph(graph, 'tx');
}

function renderAddress(overview) {
  const date = dateParts(overview.lastActiveAt);
  const created = dateParts(overview.createdAt);
  const outgoing = overview.transfers.filter((item) => item.direction === 'out').length;
  const tokenCount = overview.tokens.length + (overview.tokensTruncated ? '+' : '');

  renderSummary([
    {
      label: 'TRX 余额',
      value: formatAmount(overview.balanceSun, 6),
      sub: 'TRON 原生资产 · 单位 TRX',
      className: 'is-small',
    },
    {
      label: 'TRC20 持仓',
      value: `${tokenCount} 种`,
      sub: overview.tokensTruncated ? '仅展示前 12 种非零代币' : '当前非零代币余额',
    },
    {
      label: '近期流出记录',
      value: `${outgoing} 笔`,
      sub: `共读取 ${overview.transfers.length} 条最近转账`,
    },
    {
      label: '最近链上活跃',
      value: date ? date.summary : '暂无记录',
      sub: created ? `创建于 ${created.summary}` : '未获取到创建时间',
      className: 'is-small',
    },
  ]);

  $('addressPanel').hidden = false;
  $('recoveryPanel').hidden = false;
  resetRecoveryPanel();
  $('addressFull').textContent = overview.address;
  $('addressMeta').textContent = `${overview.transfers.length} 条最近记录 · 数据扫描于 ${dateParts(overview.scannedAt)?.full || '—'}`;
  $('addressAvatar').textContent = overview.address.slice(1, 2);
  let hue = 0;
  for (const char of overview.address) hue = (hue + char.charCodeAt(0) * 7) % 360;
  $('addressAvatar').style.setProperty('--hue', String(hue));
  $('addressExplorer').href = addressUrl(overview.address);

  if (overview.tokens.length) {
    $('tokenList').innerHTML = overview.tokens.map((token) => `
      <span class="token-chip" title="${escapeHtml(token.contract)}">
        <strong>${escapeHtml(token.symbol || 'TOKEN')}</strong>
        <span>${escapeHtml(formatAmount(token.value, token.decimals))}</span>
      </span>
    `).join('');
  } else {
    $('tokenList').innerHTML = '<span class="token-empty">未发现非零 TRC20 持仓</span>';
  }

  $('traceControls').hidden = false;
  $('pathTools').hidden = true;
  $('pathResults').hidden = true;
  $('clearPathBtn').hidden = true;
  $('traceDirection').value = state.filters.direction;
  $('traceDepth').value = String(state.filters.depth);
  $('traceBranch').value = String(state.filters.branch);
  populateAssetOptions(overview.transfers);
  $('traceAsset').value = state.filters.asset;

  $('explorerLink').href = addressUrl(overview.address);
  $('explorerLink').hidden = false;
  $('graphSubtitle').textContent = `从 ${shortAddress(overview.address)} 出发，逐层读取近期转账`;
  $('graphNote').textContent = '追踪基于近期已确认的 TRX/TRC10、TRC20 及节点已返回的内部记录，不包含完整历史、所有内部调用与交易所内部账本。';
  $('traceMeta').textContent = '准备扫描…';
  $('tableTitle').textContent = '地址最近流水';
  $('tableCoverage').textContent = historyCoverageText(overview.coverage);
  $('recordCount').textContent = `${overview.transfers.length} 条`;
  renderTable(overview.transfers, true);
  renderWarnings(overview.warnings);
  renderGraphLoading('正在逐层扫描地址，公共节点繁忙时可能需要 10–30 秒…');
}

function recoveryAmount(rawValue) {
  if (rawValue === null || rawValue === undefined) return '—';
  return formatAmount(rawValue, 6);
}

function recoveryPositive(rawValue) {
  try {
    return BigInt(String(rawValue || 0)) > 0n;
  } catch {
    return false;
  }
}

function recoveryResourceLabel(resource) {
  if (resource === 'ENERGY') return '能量';
  if (resource === 'BANDWIDTH') return '带宽';
  if (resource === 'TRON_POWER') return 'TRON Power';
  return '其他资源';
}

function recoveryRemaining(expireAt) {
  const remaining = Number(expireAt) - Date.now();
  if (!Number.isFinite(remaining) || remaining <= 0) return '';
  const days = Math.ceil(remaining / 86_400_000);
  if (days >= 1) return `约 ${days} 天后到期`;
  const hours = Math.max(1, Math.ceil(remaining / 3_600_000));
  return `约 ${hours} 小时后到期`;
}

function resetRecoveryPanel() {
  state.recovery = null;
  $('checkRecoveryBtn').disabled = false;
  $('checkRecoveryBtn').textContent = '检查锁定资金';
  $('recoveryContent').innerHTML = `
    <div class="recovery-start">
      <div>
        <strong>读取该地址的链上质押与奖励状态</strong>
        <p>可查看自身质押、每笔解冻申请的到期时间、已到期可提取 TRX，以及待领取投票/出块奖励。</p>
      </div>
      <span class="recovery-readonly">只读查询 · 不发起交易</span>
    </div>
  `;
}

async function loadRecoveryStatus() {
  if (state.kind !== 'address' || !state.address) return;
  const seq = state.requestSeq;
  const address = state.address;
  $('checkRecoveryBtn').disabled = true;
  $('checkRecoveryBtn').textContent = '检查中…';
  $('recoveryContent').innerHTML = `
    <div class="recovery-loading" role="status">
      <span class="mini-spinner" aria-hidden="true"></span>
      正在读取账户质押、解冻记录和可领取奖励…
    </div>
  `;

  try {
    const recovery = await apiFetch(
      `/api/address/${encodeURIComponent(address)}/recovery?network=${encodeURIComponent(state.network)}`,
    );
    if (seq !== state.requestSeq || state.address !== address) return;
    state.recovery = recovery;
    renderRecovery(recovery);
  } catch (error) {
    if (seq !== state.requestSeq || state.address !== address) return;
    state.recovery = null;
    $('checkRecoveryBtn').disabled = false;
    $('checkRecoveryBtn').textContent = '重新检查';
    $('recoveryContent').innerHTML = `
      <div class="recovery-message is-error" role="alert">
        <span>${escapeHtml(error.message)}</span>
        <button class="secondary-button compact" type="button" data-recovery-action="retry">重试</button>
      </div>
    `;
  }
}

function renderRecovery(data) {
  const staked = data.staked || {};
  const unstaking = data.unstaking || {};
  const legacy = data.legacy || {};
  const delegated = data.delegatedOut || {};
  const entries = Array.isArray(unstaking.entries) ? unstaking.entries : [];
  const waitingCount = entries.filter((entry) => entry.status === 'waiting').length;
  const withdrawable = recoveryPositive(unstaking.withdrawableSun);
  const hasRewards = recoveryPositive(data.rewardsSun);
  const stakedTotal = recoveryAmount(staked.totalSun);
  const rewardUnknown = data.rewardStatus === 'error' || data.rewardsSun === null;

  $('checkRecoveryBtn').disabled = false;
  $('checkRecoveryBtn').textContent = '重新检查';

  const stakedHints = [
    `带宽 ${recoveryAmount(staked.bandwidthSun)}`,
    `能量 ${recoveryAmount(staked.energySun)}`,
  ];
  if (recoveryPositive(staked.otherSun)) stakedHints.push(`其他 ${recoveryAmount(staked.otherSun)}`);

  const metrics = [
    {
      label: '到期可提取',
      value: recoveryAmount(unstaking.withdrawableSun),
      hint: withdrawable ? '解冻等待期已结束，可由所有者提取' : '暂无已到期的解冻金额',
      ready: withdrawable,
    },
    {
      label: '待领取奖励',
      value: recoveryAmount(data.rewardsSun),
      hint: rewardUnknown ? '奖励来源读取失败，请在官方钱包核对' : '投票 / 出块分红，以节点返回为准',
      ready: hasRewards,
      unknown: rewardUnknown,
    },
    {
      label: '自身质押中',
      value: stakedTotal,
      hint: stakedHints.join(' · '),
      ready: false,
    },
    {
      label: '解冻等待中',
      value: recoveryAmount(unstaking.pendingSun),
      hint: waitingCount ? `${waitingCount} 笔申请尚未到可提取时间` : '暂无等待中的解冻申请',
      ready: false,
    },
  ];

  const steps = [];
  if (withdrawable) {
    steps.push(`已有 <strong>${escapeHtml(recoveryAmount(unstaking.withdrawableSun))} TRX</strong> 的解冻到期。由地址所有者在官方钱包的「资源 / 质押 2.0」中选择 <strong>提取（Withdraw）</strong>并签名。`);
  }
  if (hasRewards) {
    steps.push(`检测到 <strong>${escapeHtml(recoveryAmount(data.rewardsSun))} TRX</strong> 待领取奖励。请在官方钱包的投票或奖励页面自行领取，FlowScope 不会代领。`);
  }
  if (recoveryPositive(unstaking.pendingSun)) {
    steps.push(`尚有 <strong>${escapeHtml(recoveryAmount(unstaking.pendingSun))} TRX</strong> 处于解冻等待期，请以下方每笔申请的到期时间为准；到期后再提取。`);
  }
  if (recoveryPositive(staked.totalSun)) {
    steps.push(`如需唤回仍在质押的 TRX，先在官方钱包发起 <strong>解冻（Unstake）</strong>。主网当前通常需等待 14 天，链参数可能调整，实际以解冻申请显示的时间为准。`);
  }
  if (recoveryPositive(delegated.totalSun)) {
    steps.push(`另有 <strong>${escapeHtml(recoveryAmount(delegated.totalSun))} TRX</strong> 对外委托资源，未计入上方“自身质押”。如需收回，先在官方钱包取消委托；是否受锁定期限制以委托记录为准。`);
  }
  if (recoveryPositive(legacy.totalSun)) {
    steps.push(`检测到 <strong>${escapeHtml(recoveryAmount(legacy.totalSun))} TRX</strong> 的 Stake 1.0 旧版冻结。请使用官方钱包的旧版资源 / 解冻入口，可操作时间以链上冻结到期字段为准。`);
  }
  if (!steps.length && !rewardUnknown) {
    steps.push('未检测到上述质押、解冻、到期可提取金额或待领取奖励。该结果不包括 TRC20/TRC10 合约锁仓、跨链桥、交易所内部余额或他人委托给该地址的资源。');
  }

  const warnings = [...(data.warnings || [])];
  if (data.activated === false) {
    warnings.push('节点返回的账户状态为空：该地址可能尚未激活，也可能是节点数据暂未同步；请先核对地址与网络。');
  }

  const unlockRows = entries.map((entry) => {
    const date = dateParts(entry.expireAt);
    const isWithdrawable = entry.status === 'withdrawable';
    const status = isWithdrawable
      ? '已到期 · 可提取'
      : entry.expireAt
        ? recoveryRemaining(entry.expireAt)
        : '到期时间未返回';
    return `
      <div class="recovery-unlock-row">
        <span class="recovery-resource">${escapeHtml(recoveryResourceLabel(entry.resource))}</span>
        <strong title="${escapeHtml(recoveryAmount(entry.amountSun))} TRX">${escapeHtml(recoveryAmount(entry.amountSun))} <small>TRX</small></strong>
        <span class="recovery-unlock-status ${isWithdrawable ? 'is-ready' : ''}">${escapeHtml(status)}</span>
        <time>${date ? escapeHtml(date.full) : '—'}</time>
      </div>
    `;
  }).join('');

  const checked = dateParts(data.checkedAt);
  const explorerUrl = addressUrl(data.address || state.address);

  $('recoveryContent').innerHTML = `
    <div class="recovery-metrics">
      ${metrics.map((metric) => `
        <article class="recovery-metric ${metric.ready ? 'is-ready' : ''} ${metric.unknown ? 'is-unknown' : ''}">
          <span>${escapeHtml(metric.label)}</span>
          <strong title="${escapeHtml(metric.value)} TRX">${escapeHtml(metric.value)}<small>TRX</small></strong>
          <p>${escapeHtml(metric.hint)}</p>
        </article>
      `).join('')}
    </div>

    ${warnings.length ? `
      <div class="recovery-warnings">
        ${warnings.map((warning) => `<p>${escapeHtml(warning)}</p>`).join('')}
      </div>
    ` : ''}

    <div class="recovery-detail-grid">
      <section class="recovery-steps-card">
        <h3>所有者操作清单</h3>
        <ol class="recovery-steps">${steps.map((step) => `<li>${step}</li>`).join('')}</ol>
      </section>
      ${unlockRows ? `
        <section class="recovery-unlocks">
          <h3>解冻申请明细 <span>${entries.length} 笔</span></h3>
          <div class="recovery-unlock-head" aria-hidden="true">
            <span>资源</span><span>金额</span><span>状态</span><span>可提取时间</span>
          </div>
          ${unlockRows}
        </section>
      ` : `
        <section class="recovery-scope-card">
          <h3>检查范围</h3>
          <p>${escapeHtml(data.note || '仅覆盖节点返回的原生质押、解冻与奖励状态。')}</p>
        </section>
      `}
    </div>

    <div class="recovery-meta-row">
      <span>可用余额 ${escapeHtml(recoveryAmount(data.availableBalanceSun))} TRX（不计入锁定金额） · 检查于 ${checked ? escapeHtml(checked.full) : '—'}</span>
      <div class="recovery-meta-actions">
        <button class="text-button" type="button" data-recovery-action="copy-address">复制地址</button>
        <a class="text-button" href="${escapeHtml(explorerUrl)}" target="_blank" rel="noopener noreferrer">在 Tronscan 核对 ↗</a>
      </div>
    </div>
    <p class="recovery-disclaimer">“唤回”只能由地址所有者通过官方钱包签名完成。FlowScope 不接触私钥、不代签、不广播交易，也无法撤回普通转账、他人地址资产或不具备通用提取方法的合约锁仓。</p>
  `;
}

function assetSymbol(transfer) {
  const kind = transfer.kind || transfer.asset;
  if (transfer.symbol) return transfer.symbol;
  if (kind === 'trx') return 'TRX';
  if (kind === 'trc10') return `TRC10 #${transfer.assetId || '?'}`;
  return kind === 'trc20' ? 'TRC20' : 'TOKEN';
}

function assetIdentifier(transfer) {
  const kind = transfer.kind || transfer.asset;
  if (transfer.contract) return transfer.contract;
  if (kind === 'trc10') return `TRC10 ID ${transfer.assetId || '未知'}`;
  return kind === 'trx' ? 'TRX' : '—';
}

function originLabel(transfer) {
  if (transfer.internal) return '内部转账';
  if (transfer.origin === 'event') return '合约事件';
  return '直接转账';
}

function historyCoverageText(coverage) {
  if (!coverage) return '仅展示本次接口返回的近期记录，不代表完整历史；内部转账以节点实际返回为准。';
  const failedSources = [coverage.transactions, coverage.trc20]
    .filter((source) => source?.status === 'error').length;
  const parts = [];
  if (failedSources) parts.push(`${failedSources} 个记录来源读取失败，当前列表不完整`);
  if (coverage.historyLimited) {
    parts.push(`每个来源最多读取 ${coverage.maxPages} 页，仍有更早记录未载入`);
  } else if (coverage.hasMoreHistory) {
    parts.push('接口提示仍有更早记录，当前尚未继续翻页');
  }
  parts.push('不等同完整历史；合约内部转账仅覆盖节点已返回的部分');
  return `${parts.join('；')}。`;
}

function populateAssetOptions(transfers) {
  const select = $('traceAsset');
  const assets = new Map();
  for (const transfer of transfers) {
    if (transfer.kind === 'trc20' && transfer.contract) {
      if (!assets.has(transfer.contract)) {
        assets.set(transfer.contract, {
          value: transfer.contract,
          label: `${transfer.symbol || shortAddress(transfer.contract)} · ${shortAddress(transfer.contract)}`,
        });
      }
    } else if (transfer.kind === 'trc10' && transfer.assetId) {
      const value = `TRC10:${transfer.assetId}`;
      if (!assets.has(value)) {
        assets.set(value, {
          value,
          label: `${transfer.symbol || `TRC10 #${transfer.assetId}`} · ID ${transfer.assetId}`,
        });
      }
    }
  }
  select.innerHTML = [
    '<option value="all">全部资产</option>',
    '<option value="TRX">仅 TRX</option>',
    '<option value="TRC10">全部 TRC10</option>',
    ...[...assets.values()].map(({ value, label }) => (
      `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`
    )),
  ].join('');
}

function readTraceFilters() {
  return {
    direction: $('traceDirection').value === 'in' ? 'in' : 'out',
    depth: Number($('traceDepth').value) || 1,
    branch: Number($('traceBranch').value) || 5,
    asset: $('traceAsset').value || 'all',
  };
}

function setTraceBusy(busy) {
  $('applyTraceBtn').disabled = busy;
  $('applyTraceBtn').textContent = busy ? '扫描中…' : '重新追踪';
  $('traceDirection').disabled = busy;
  $('traceDepth').disabled = busy;
  $('traceBranch').disabled = busy;
  $('traceAsset').disabled = busy;
}

async function runTrace(seq = state.requestSeq) {
  if (state.kind !== 'address' || !state.address) return;
  const previousTarget = $('pathTarget').value.trim();
  state.filters = readTraceFilters();
  state.selectedAddress = null;
  state.pathAnalysis = null;
  state.activePathIndex = 0;
  $('pathResults').hidden = true;
  $('clearPathBtn').hidden = true;
  $('nodeInspector').hidden = true;
  setTraceBusy(true);
  renderGraphLoading('正在逐层扫描地址，公共节点繁忙时可能需要 10–30 秒…');
  $('traceMeta').textContent = '正在读取交易…';

  try {
    const trace = await apiFetch('/api/trace', {
      method: 'POST',
      body: JSON.stringify({
        network: state.network,
        address: state.address,
        ...state.filters,
      }),
    });
    if (seq !== state.requestSeq) return;
    state.trace = trace;
    state.graphData = trace;
    renderGraph(trace, trace.direction);
    renderWarnings([...(state.overview?.warnings || []), ...(trace.warnings || [])]);
    $('pathTools').hidden = false;
    if (isValidTargetAddress(previousTarget)) analyzePath(previousTarget);

    const truncation = trace.truncated ? ' · 已达扫描上限，部分分支未展开' : '';
    $('traceMeta').textContent = `已扫描 ${trace.scannedAddresses} 个地址 · ${trace.edges.length} 笔转移${truncation}`;
    $('graphSubtitle').textContent = trace.direction === 'in'
      ? `向上游追溯资金来源 · ${trace.depth} 层以内`
      : `向下游追踪资金去向 · ${trace.depth} 层以内`;
    const historyLimit = trace.coverage?.historyLimitedAddresses
      ? ` ${trace.coverage.historyLimitedAddresses} 个已扫描地址仍有更早历史未载入。`
      : '';
    $('graphNote').textContent = `${trace.note}${historyLimit}${trace.truncated ? ' 已达到本次扫描地址上限，部分分支未展开。' : ''}`;
  } catch (error) {
    if (seq !== state.requestSeq) return;
    renderGraphError(error.message);
    $('traceMeta').textContent = '追踪未完成';
  } finally {
    if (seq === state.requestSeq) setTraceBusy(false);
  }
}

function currentPathStart() {
  const graph = state.graphData;
  return graph?.start
    || state.address
    || state.tx?.owner
    || graph?.nodes?.find((node) => node.isStart)?.address
    || null;
}

function analyzePath(rawTarget) {
  const target = String(rawTarget || $('pathTarget').value).trim();
  if (!state.graphData?.edges?.length) {
    showToast('当前图谱还没有可分析的转移记录');
    return;
  }
  if (!isValidTargetAddress(target)) {
    showToast('请输入有效的 T 开头 TRON 地址');
    $('pathTarget').focus();
    return;
  }
  const start = currentPathStart();
  if (!start) {
    showToast('无法确定路径起点');
    return;
  }
  if (target === start) {
    showToast('目标地址与当前起点相同');
    return;
  }

  const direction = state.graphData.direction === 'in' ? 'in' : 'out';
  const paths = findObservedPaths(state.graphData.edges, start, target, {
    direction,
    limit: 5,
  });
  state.pathAnalysis = { target, start, direction, paths };
  state.activePathIndex = 0;
  $('pathTarget').value = target;
  $('clearPathBtn').hidden = false;
  renderPathResults();
  renderGraph(state.graphData, state.graphData.direction);
}

function selectObservedPath(index) {
  if (!state.pathAnalysis?.paths?.[index]) return;
  state.activePathIndex = index;
  renderPathResults();
  renderGraph(state.graphData, state.graphData.direction);
}

function clearPathAnalysis() {
  state.pathAnalysis = null;
  state.activePathIndex = 0;
  $('pathTarget').value = '';
  $('pathResults').hidden = true;
  $('pathResults').innerHTML = '';
  $('clearPathBtn').hidden = true;
  if (state.graphData) renderGraph(state.graphData, state.graphData.direction);
}

function renderPathResults() {
  const container = $('pathResults');
  const analysis = state.pathAnalysis;
  if (!analysis) {
    container.hidden = true;
    container.innerHTML = '';
    return;
  }

  container.hidden = false;
  const { paths, target, direction } = analysis;
  if (!paths.length) {
    const truncated = state.trace?.truncated;
    container.className = 'path-results is-empty';
    container.innerHTML = `
      <strong>当前已扫描记录中未找到路径</strong>
      <p>目标地址：<code>${escapeHtml(target)}</code></p>
      <span>这仅表示现有图谱中没有连通路径，<b>不等于链上不存在路径</b>。${truncated ? '本次扫描已触及地址上限，' : ''}可提高层数和分支数、放宽资产筛选后重新追踪，或先查询目标地址确认其近期流水。</span>
    `;
    return;
  }

  const activePath = paths[state.activePathIndex] || paths[0];
  container.className = 'path-results has-paths';
  const directionLabel = direction === 'in'
    ? '以下按资金实际流向展示“目标来源地址 → 当前追踪起点”的路径。'
    : '以下按资金实际流向展示“当前起点 → 目标地址”的路径。';
  const tabs = paths.length > 1 ? `
    <div class="path-tabs" role="tablist" aria-label="候选路径">
      ${paths.map((path, index) => `
        <button type="button" role="tab" aria-selected="${index === state.activePathIndex}"
          class="path-tab ${index === state.activePathIndex ? 'is-active' : ''}"
          data-path-index="${index}">
          路径 ${index + 1} · ${path.hopCount} 跳
        </button>
      `).join('')}
    </div>
  ` : '';

  container.innerHTML = `
    <div class="path-result-header">
      <div>
        <span class="section-kicker">OBSERVED ROUTE</span>
        <h3>找到 ${paths.length} 条已观测候选路径</h3>
        <p>${escapeHtml(directionLabel)} 最多列出 5 条较短路径；其余连线和节点会弱化显示。</p>
      </div>
      <span class="path-target-badge">目标 ${escapeHtml(shortAddress(target))}</span>
    </div>
    ${tabs}
    <ol class="path-hops">
      ${activePath.hops.map((hop, hopIndex) => {
        const date = dateParts(hop.timestamp);
        const amount = formatAmount(hop.value, hop.decimals);
        const asset = escapeHtml(assetSymbol(hop));
        const marker = amountMarkerFor(hop);
        return `
          <li class="path-hop ${marker ? 'has-amount-marker' : ''}">
            <span class="path-hop-index">${String(hop.pathIndex + 1).padStart(2, '0')}</span>
            <div class="path-hop-body">
              <div class="path-hop-route">
                <a href="${addressUrl(hop.source)}" target="_blank" rel="noopener noreferrer">${escapeHtml(shortAddress(hop.source))}</a>
                <span class="path-arrow">→</span>
                <a href="${addressUrl(hop.target)}" target="_blank" rel="noopener noreferrer">${escapeHtml(shortAddress(hop.target))}</a>
              </div>
              <div class="path-hop-meta">
                <strong>${amount} ${asset}</strong>
                ${hop.internal ? '<span class="internal-badge">内部记录</span>' : ''}
                <span>${date ? date.full : '时间未知'}</span>
                <a href="${txUrl(hop.txHash)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(hop.txHash)}">核验交易 ${escapeHtml(shortHash(hop.txHash))} ↗</a>
                <button class="path-marker-button ${marker ? 'has-marker' : ''}" type="button" data-path-hop-index="${hopIndex}">
                  ${marker ? `${markerBadgeHtml(marker)}<span>编辑备注</span>` : '＋ 标记此金额'}
                </button>
              </div>
              ${marker?.note ? `<p class="path-hop-note">${escapeHtml(marker.note)}</p>` : ''}
            </div>
          </li>
        `;
      }).join('')}
    </ol>
  `;
}

function renderWarnings(warnings) {
  const unique = [...new Set((warnings || []).filter(Boolean))];
  const container = $('graphWarnings');
  if (!unique.length) {
    container.hidden = true;
    container.innerHTML = '';
    return;
  }
  container.hidden = false;
  container.innerHTML = unique.slice(0, 4).map((warning) => (
    `<p>注意：${escapeHtml(warning)}</p>`
  )).join('') + (unique.length > 4 ? `<p>另有 ${unique.length - 4} 条节点警告。</p>` : '');
}

function renderGraphLoading(message) {
  $('graphContainer').innerHTML = `
    <div class="graph-placeholder">
      <div class="loader-orbit"><span></span></div>
      <strong>正在生成流向图</strong>
      <span>${escapeHtml(message)}</span>
    </div>
  `;
}

function renderGraphError(message) {
  $('graphContainer').innerHTML = `
    <div class="graph-empty">
      <strong>流向图暂时无法生成</strong>
      <span>${escapeHtml(message)}</span>
      <button class="secondary-button compact" type="button" data-graph-action="retry-trace">重试追踪</button>
    </div>
  `;
}

function transactionGraph(tx) {
  const nodes = new Map();
  const edges = [];
  const ensureNode = (address, level) => {
    if (!address) return;
    if (!nodes.has(address)) {
      nodes.set(address, {
        address,
        level,
        isStart: address === tx.owner,
      });
    }
  };

  for (const transfer of tx.transfers) {
    ensureNode(transfer.from, 0);
    ensureNode(transfer.to, 1);
    edges.push({
      ...transfer,
      source: transfer.from,
      target: transfer.to,
    });
  }

  if (!nodes.size && tx.owner) ensureNode(tx.owner, 0);
  return {
    nodes: [...nodes.values()],
    edges,
    direction: 'tx',
    start: tx.owner,
    depth: 1,
  };
}

function aggregateEdges(edges) {
  const groups = new Map();
  for (const edge of edges) {
    const key = [
      edge.source,
      edge.target,
      edge.contract || edge.assetId || 'TRX',
      edge.symbol || 'TOKEN',
      edge.decimals,
      edge.internal ? 'internal' : (edge.origin || 'direct'),
    ].join('|');
    if (!groups.has(key)) {
      groups.set(key, {
        ...edge,
        value: String(edge.value || '0'),
        count: 1,
        txHashes: [edge.txHash],
        records: [edge],
      });
    } else {
      const group = groups.get(key);
      try {
        group.value = (BigInt(group.value) + BigInt(edge.value || 0)).toString();
      } catch {
        // Keep the first raw value if malformed chain data is encountered.
      }
      group.count += 1;
      group.records.push(edge);
      if (!group.txHashes.includes(edge.txHash)) group.txHashes.push(edge.txHash);
    }
  }
  return [...groups.values()].map((group) => ({
    ...group,
    localMarkers: group.records.map((edge) => amountMarkerFor(edge)).filter(Boolean),
  }));
}

function renderGraph(graph, mode = 'out') {
  const container = $('graphContainer');
  const nodes = graph.nodes || [];
  const edges = graph.edges || [];
  const activePath = state.pathAnalysis?.paths?.[state.activePathIndex] || null;
  const pathTarget = state.pathAnalysis?.target || null;
  state.selectedAddress = null;
  $('nodeInspector').hidden = true;

  if (!edges.length) {
    container.innerHTML = `
      <div class="graph-empty">
        <strong>没有可展示的资金路径</strong>
        <span>最近记录中没有符合当前方向、资产和层数条件的转账。可切换“全部资产”、反向追踪或提高层数后重试。</span>
      </div>
    `;
    return;
  }

  const NODE_W = 208;
  const NODE_H = 82;
  const GAP_X = 104;
  const GAP_Y = 26;
  const PAD = 26;
  const maxLevel = Math.max(...nodes.map((node) => Number(node.level) || 0), 0);
  const xForLevel = (level) => (
    mode === 'in' ? maxLevel - (Number(level) || 0) : (Number(level) || 0)
  );

  const columns = new Map();
  for (const node of nodes) {
    const xIndex = xForLevel(node.level);
    if (!columns.has(xIndex)) columns.set(xIndex, []);
    columns.get(xIndex).push(node);
  }
  for (const list of columns.values()) {
    list.sort((a, b) => Number(b.isStart) - Number(a.isStart) || a.address.localeCompare(b.address));
  }

  const maxColumnCount = Math.max(...[...columns.values()].map((list) => list.length), 1);
  const maxXIndex = Math.max(...columns.keys(), 0);
  const height = Math.max(
    330,
    PAD * 2 + maxColumnCount * NODE_H + (maxColumnCount - 1) * GAP_Y,
  );
  const width = Math.max(
    860,
    PAD * 2 + (maxXIndex + 1) * NODE_W + maxXIndex * GAP_X,
  );

  const positions = new Map();
  for (const [xIndex, list] of columns) {
    const columnHeight = list.length * NODE_H + (list.length - 1) * GAP_Y;
    let y = (height - columnHeight) / 2;
    for (const node of list) {
      positions.set(node.address, {
        x: PAD + xIndex * (NODE_W + GAP_X),
        y,
        node,
      });
      y += NODE_H + GAP_Y;
    }
  }

  const aggregated = aggregateEdges(edges);
  const pairIndexes = new Map();
  const paths = aggregated.map((edge) => {
    const source = positions.get(edge.source);
    const target = positions.get(edge.target);
    if (!source || !target) return '';

    const pairKey = `${edge.source}:${edge.target}`;
    const pairIndex = pairIndexes.get(pairKey) || 0;
    pairIndexes.set(pairKey, pairIndex + 1);

    const sx = source.x;
    const sy = source.y + NODE_H / 2;
    const tx = target.x;
    const ty = target.y + NODE_H / 2;
    const forward = tx >= sx;
    const x1 = forward ? sx + NODE_W : sx;
    const x2 = forward ? tx : tx + NODE_W;
    const dx = Math.max(46, Math.abs(x2 - x1) * 0.42);
    const bend = pairIndex % 2 === 0 ? Math.min(pairIndex * 9, 24) : -Math.min(pairIndex * 7, 18);
    const c1x = forward ? x1 + dx : x1 - dx;
    const c2x = forward ? x2 - dx : x2 + dx;
    const d = `M ${x1} ${sy} C ${c1x} ${sy + bend}, ${c2x} ${ty - bend}, ${x2} ${ty}`;
    const midX = (x1 + 3 * c1x + 3 * c2x + x2) / 8;
    const midY = (sy + 3 * (sy + bend) + 3 * (ty - bend) + ty) / 8;
    const label = `${formatCompact(edge.value, edge.decimals)} ${edge.symbol || ''}${edge.count > 1 ? ` · ${edge.count}笔` : ''}`;
    const labelWidth = Math.min(190, label.length * 5.7 + 12);
    const onPath = Boolean(activePath && edgeBelongsToPath(edge, activePath));
    const hasLocalMarker = edge.localMarkers.length > 0;
    const edgeKind = edge.kind || edge.asset;
    const edgeClass = `flow-edge ${edgeKind === 'trc20' ? 'trc20' : edgeKind === 'trc10' ? 'trc10' : 'trx'} ${edge.internal ? 'internal' : ''} ${forward ? '' : 'backward'} ${onPath ? 'is-path' : ''} ${hasLocalMarker ? 'has-local-marker' : ''}`;
    const groupClass = `flow-edge-group ${activePath ? (onPath ? 'is-path' : 'is-dimmed') : ''} ${hasLocalMarker ? 'group-has-marker' : ''}`;
    const arrow = onPath ? 'url(#arrowhead-path)' : 'url(#arrowhead)';
    const fullValue = formatAmount(edge.value, edge.decimals);
    const localMarkerText = edge.localMarkers.map((item) => `本地标记：${markerTitle(item)}`).join('\n');
    const title = `${edge.symbol}: ${fullValue}${edge.count > 1 ? `；共 ${edge.count} 笔` : ''}\n${originLabel(edge)}${edge.assetId ? ` · TRC10 ID ${edge.assetId}` : ''}\n${edge.source} → ${edge.target}\n${edge.txHashes?.[0] || edge.txHash || ''}${localMarkerText ? `\n${localMarkerText}` : ''}`;

    return `
      <g class="${groupClass}">
        <title>${escapeHtml(title)}</title>
        <path class="${edgeClass}" d="${d}" marker-end="${arrow}"/>
        <rect class="edge-label-bg" x="${midX - labelWidth / 2}" y="${midY - 9}" width="${labelWidth}" height="16" rx="5"/>
        <text class="edge-label" x="${midX}" y="${midY - 1}" text-anchor="middle" dominant-baseline="middle">${escapeHtml(label)}</text>
        ${hasLocalMarker ? `<circle class="edge-marker-dot" cx="${midX + labelWidth / 2 + 5}" cy="${midY - 8}" r="4.5"/>` : ''}
      </g>
    `;
  }).join('');

  const nodeHtml = nodes.map((node) => {
    const position = positions.get(node.address);
    if (!position) return '';
    const incoming = edges.filter((edge) => edge.target === node.address).length;
    const outgoing = edges.filter((edge) => edge.source === node.address).length;
    let levelLabel = `第 ${node.level} 层`;
    if (node.address === pathTarget) levelLabel = '路径目标';
    else if (node.isStart || node.address === graph.start) levelLabel = '追踪起点';
    else if (mode === 'in') levelLabel = `上游第 ${node.level} 层`;
    else if (mode === 'tx') levelLabel = node.level === 0 ? '转出地址' : '接收地址';

    const onPath = pathContainsAddress(activePath, node.address);
    const nodeStateClass = activePath
      ? `${onPath ? 'is-path-node' : 'is-dimmed'} ${node.address === pathTarget ? 'is-target-node' : ''}`
      : '';

    return `
      <button
        type="button"
        class="graph-node ${node.isStart || node.address === graph.start ? 'is-start' : ''} ${nodeStateClass}"
        data-node="${escapeHtml(node.address)}"
        style="left:${position.x}px;top:${position.y}px"
        title="${escapeHtml(node.address)}"
      >
        <span class="node-level">${escapeHtml(levelLabel)}</span>
        <span class="node-address">${escapeHtml(shortAddress(node.address))}</span>
        <span class="node-meta">流入 ${incoming} · 流出 ${outgoing} · 点击操作</span>
      </button>
    `;
  }).join('');

  container.innerHTML = `
    <div class="graph-scroll">
      <div class="graph-canvas" style="width:${width}px;height:${height}px">
        <svg class="graph-svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">
          <defs>
            <marker id="arrowhead" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="strokeWidth">
              <path d="M0,0 L8,4 L0,8 Z" fill="rgba(126, 190, 169, 0.62)"/>
            </marker>
            <marker id="arrowhead-path" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto" markerUnits="strokeWidth">
              <path d="M0,0 L9,4.5 L0,9 Z" fill="#66e3b4"/>
            </marker>
          </defs>
          ${paths}
        </svg>
        <div class="node-layer">${nodeHtml}</div>
      </div>
    </div>
  `;

  requestAnimationFrame(() => {
    const scroller = container.querySelector('.graph-scroll');
    if (scroller && mode === 'in') scroller.scrollLeft = scroller.scrollWidth;
  });
}

function selectNode(address) {
  state.selectedAddress = address;
  document.querySelectorAll('.graph-node').forEach((node) => {
    node.classList.toggle('is-selected', node.dataset.node === address);
  });
  renderNodeInspector(address);
}

function renderNodeInspector(address) {
  const inspector = $('nodeInspector');
  if (!address) {
    inspector.hidden = true;
    inspector.innerHTML = '';
    return;
  }
  inspector.hidden = false;
  inspector.innerHTML = `
    <span class="inspector-label">SELECTED ADDRESS</span>
    <code>${escapeHtml(address)}</code>
    <div class="inspector-actions">
      <button type="button" data-node-action="copy">复制</button>
      <button type="button" data-node-action="query">查询流水</button>
      <button type="button" data-node-action="out">追踪去向</button>
      <button type="button" data-node-action="in">追溯来源</button>
      <button type="button" data-node-action="target">设为路径目标</button>
      <a href="${addressUrl(address)}" target="_blank" rel="noopener noreferrer">Tronscan ↗</a>
      <button type="button" data-node-action="close" aria-label="关闭节点详情">×</button>
    </div>
  `;
}

function renderTable(transfers, isAddressView) {
  state.tableTransfers = transfers;
  state.tableIsAddressView = isAddressView;
  state.tableLimit = 20;
  renderTablePage();
}

function renderTablePage() {
  const transfers = state.tableTransfers;
  const isAddressView = state.tableIsAddressView;
  const tbody = $('transferRows');
  const tableWrap = document.querySelector('.table-wrap');
  const empty = $('tableEmpty');
  const more = $('tableMore');

  if (!transfers.length) {
    tbody.innerHTML = '';
    tableWrap.hidden = true;
    empty.hidden = false;
    more.hidden = true;
    return;
  }

  tableWrap.hidden = false;
  empty.hidden = true;
  const visibleTransfers = transfers.slice(0, state.tableLimit);
  tbody.innerHTML = visibleTransfers.map((transfer, transferIndex) => {
    const date = dateParts(transfer.timestamp);
    let direction = '转移';
    let directionClass = 'neutral';
    if (isAddressView) {
      if (transfer.direction === 'out') {
        direction = '流出';
        directionClass = 'out';
      } else if (transfer.direction === 'in') {
        direction = '流入';
        directionClass = 'in';
      }
    }
    const symbol = assetSymbol(transfer);
    const amount = splitAmount(transfer.value, transfer.decimals);
    const rawTitle = transfer.decimals === null || transfer.decimals === undefined
      ? `原始最小单位：${transfer.value}`
      : `精确数量：${amount.exact} ${symbol}；原始值：${transfer.value}`;
    const marker = amountMarkerFor(transfer);

    return `
      <tr class="${marker ? 'has-amount-marker' : ''}">
        <td class="time-cell" title="${escapeHtml(date?.full || '')}">${escapeHtml(date?.table || '—')}</td>
        <td><span class="direction-badge ${directionClass}">${direction}</span></td>
        <td>
          <span class="asset-cell" title="${escapeHtml(`${originLabel(transfer)} · ${assetIdentifier(transfer)}`)}">
            <i class="asset-icon ${transfer.kind === 'trx' ? 'trx' : transfer.kind === 'trc10' ? 'trc10' : ''}">${escapeHtml(symbol.slice(0, 1))}</i>
            <span class="asset-name">${escapeHtml(symbol)}</span>
            ${transfer.internal ? '<small class="origin-tag">内部</small>' : transfer.kind === 'trc10' ? '<small class="origin-tag">TRC10</small>' : ''}
          </span>
        </td>
        <td class="amount-cell" title="${escapeHtml(rawTitle)}">
          <span class="amount-value">${escapeHtml(amount.exact)}</span>
          <span class="amount-raw">raw ${escapeHtml(transfer.value)}</span>
        </td>
        <td><button type="button" class="address-button" data-address="${escapeHtml(transfer.from)}" title="${escapeHtml(transfer.from)}">${escapeHtml(shortAddress(transfer.from))}</button></td>
        <td><button type="button" class="address-button" data-address="${escapeHtml(transfer.to)}" title="${escapeHtml(transfer.to)}">${escapeHtml(shortAddress(transfer.to))}</button></td>
        <td><button type="button" class="tx-button" data-tx="${escapeHtml(transfer.txHash)}" title="${escapeHtml(transfer.txHash)}">${escapeHtml(shortHash(transfer.txHash))}</button></td>
        <td class="table-marker-cell">
          ${markerBadgeHtml(marker)}
          ${marker?.note ? `<span class="table-marker-note" title="${escapeHtml(marker.note)}">${escapeHtml(marker.note)}</span>` : ''}
          <button class="table-marker-edit" type="button" data-mark-transfer-index="${transferIndex}">${marker ? '编辑' : '标记'}</button>
        </td>
      </tr>
    `;
  }).join('');

  const shown = visibleTransfers.length;
  $('recordCount').textContent = transfers.length > state.tableLimit
    ? `${shown} / ${transfers.length} 条`
    : `${transfers.length} 条`;

  if (transfers.length > shown) {
    const remaining = transfers.length - shown;
    more.hidden = false;
    $('showMoreRowsBtn').textContent = `显示更多（剩余 ${remaining} 条）`;
  } else {
    more.hidden = true;
  }
}

function currentTransfers() {
  if (state.kind === 'tx') return state.tx?.transfers || [];
  if (state.kind === 'address') return state.overview?.transfers || [];
  return [];
}

function downloadText(content, mimeType, fileLabel) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const extensionIndex = fileLabel.lastIndexOf('.');
  const fileBase = extensionIndex >= 0 ? fileLabel.slice(0, extensionIndex) : fileLabel;
  const extension = extensionIndex >= 0 ? fileLabel.slice(extensionIndex) : '';
  anchor.href = url;
  anchor.download = `flowscope-${fileBase}-${stamp}${extension}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function graphSnapshot() {
  const graph = state.graphData;
  if (!graph) return null;
  const transferKeys = new Set([...(graph.edges || []), ...currentTransfers()]
    .map((transfer) => transferFingerprint(transfer))
    .filter(Boolean));
  const amountMarkers = state.markers.filter((marker) => (
    marker.network === state.network && transferKeys.has(marker.key)
  ));
  return {
    format: 'flowscope-graph-snapshot',
    version: 3,
    exportedAt: new Date().toISOString(),
    network: state.network,
    source: {
      kind: state.kind,
      address: state.address,
      txHash: state.tx?.hash || null,
      explorer: EXPLORERS[state.network],
    },
    scan: state.trace ? {
      direction: state.trace.direction,
      depth: state.trace.depth,
      branchLimit: state.filters.branch,
      assetFilter: state.filters.asset,
      scannedAddresses: state.trace.scannedAddresses,
      truncated: state.trace.truncated,
      coverage: state.trace.coverage || state.overview?.coverage || null,
      note: state.trace.note,
    } : {
      direction: 'tx',
      depth: 1,
      coverage: state.tx?.coverage || null,
      note: '包含该笔交易的 TRX/TRC10 直接转账、TRC20 事件及节点回执已返回的内部转账。',
    },
    nodes: graph.nodes || [],
    edges: graph.edges || [],
    pathAnalysis: state.pathAnalysis,
    amountMarkers,
    markerStorage: 'local-browser-only',
    verification: {
      addressUrlTemplate: `${EXPLORERS[state.network]}/#/address/{address}`,
      transactionUrlTemplate: `${EXPLORERS[state.network]}/#/transaction/{txHash}`,
      disclaimer: '路径仅基于本次已扫描记录；未找到路径不等于链上不存在路径。报告不识别地址背后的现实身份。金额标记是用户保存在本机的备注和自定义标签，不是链上写入或官方风险认定。',
    },
  };
}

function exportGraphJson() {
  const snapshot = graphSnapshot();
  if (!snapshot || !snapshot.edges.length) {
    showToast('当前没有可导出的图谱');
    return;
  }
  downloadText(JSON.stringify(snapshot, null, 2), 'application/json;charset=utf-8', 'graph.json');
  showToast(`已导出 ${snapshot.edges.length} 笔转移及路径数据`);
}

function reportTransferRows(transfers) {
  if (!transfers.length) {
    return '<tr><td colspan="7">当前图谱没有转移记录。</td></tr>';
  }
  return transfers.map((transfer, index) => {
    const from = transfer.source || transfer.from;
    const to = transfer.target || transfer.to;
    const date = dateParts(transfer.timestamp);
    const asset = assetSymbol(transfer);
    const hash = transfer.txHash || '';
    const marker = amountMarkerFor(transfer);
    const markerCell = marker
      ? `<span class="amount-marker-badge marker-${escapeHtml(marker.label)}">${escapeHtml(markerLabel(marker))}</span>${marker.note ? `<br><span class="report-marker-note">${escapeHtml(marker.note)}</span>` : ''}`
      : '—';
    return `
      <tr>
        <td>${index + 1}</td>
        <td>${escapeHtml(date?.full || '未知')}</td>
        <td><strong>${escapeHtml(formatAmount(transfer.value, transfer.decimals))}</strong> ${escapeHtml(asset)}<br><small>${escapeHtml(originLabel(transfer))}</small></td>
        <td><a href="${addressUrl(from)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(from)}">${escapeHtml(shortAddress(from))}</a><br>→ <a href="${addressUrl(to)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(to)}">${escapeHtml(shortAddress(to))}</a></td>
        <td><a href="${txUrl(hash)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(hash)}">${escapeHtml(shortHash(hash))} ↗</a></td>
        <td>${escapeHtml(assetIdentifier(transfer))}</td>
        <td>${markerCell}</td>
      </tr>
    `;
  }).join('');
}

function buildReportHtml(snapshot) {
  const { source, scan, nodes, edges, pathAnalysis, amountMarkers = [] } = snapshot;
  const generated = new Date().toLocaleString('zh-CN', { hour12: false });
  const sourceLabel = source.kind === 'tx'
    ? `交易 ${source.txHash || ''}`
    : `地址 ${source.address || ''}`;
  const warnings = [
    ...(state.overview?.warnings || []),
    ...(state.trace?.warnings || []),
  ].filter(Boolean);
  const paths = pathAnalysis?.paths || [];
  const coverageDetail = scan.coverage?.historyLimitedAddresses
    ? `${scan.coverage.historyLimitedAddresses} 个已扫描地址仍有更早历史未载入。`
    : scan.coverage?.historyLimited
      ? '地址流水已达到本次页数上限，仍有更早记录未载入。'
      : '';

  const pathSection = pathAnalysis ? `
    <section>
      <h2>目标路径分析</h2>
      <p><b>目标地址：</b><a href="${addressUrl(pathAnalysis.target)}" target="_blank" rel="noopener noreferrer">${escapeHtml(pathAnalysis.target)}</a></p>
      ${paths.length ? paths.map((path, pathIndex) => `
        <h3>候选路径 ${pathIndex + 1} · ${path.hopCount} 跳</h3>
        <table>
          <thead><tr><th>#</th><th>时间</th><th>资产数量</th><th>实际流向</th><th>交易核验</th><th>合约 / 资产</th><th>本地标记</th></tr></thead>
          <tbody>${reportTransferRows(path.hops)}</tbody>
        </table>
      `).join('') : '<div class="notice">当前已扫描记录中未找到连通路径。这不等于链上不存在路径；扫描深度、分支数量、资产筛选和记录分页均可能造成遗漏。</div>'}
    </section>
  ` : '<section><h2>目标路径分析</h2><p>本次报告未设置目标地址。可在页面中输入目标地址后重新导出，以获得逐跳路径。</p></section>';

  const markerSection = amountMarkers.length ? `
    <section>
      <h2>本机金额标记汇总 · ${amountMarkers.length} 条</h2>
      <p class="sub">以下内容由使用者在本机添加，不是链上交易字段、官方标签或风险结论；同一交易中收发方、资产和原始金额完全相同的记录共用标记。</p>
      <table>
        <thead><tr><th>标签</th><th>金额</th><th>发送方 → 接收方</th><th>交易哈希</th><th>备注</th></tr></thead>
        <tbody>${amountMarkers.map((marker) => `
          <tr>
            <td><span class="amount-marker-badge marker-${escapeHtml(marker.label)}">${escapeHtml(markerLabel(marker))}</span></td>
            <td><strong>${escapeHtml(formatAmount(marker.value, marker.decimals))}</strong> ${escapeHtml(marker.symbol || 'TOKEN')}</td>
            <td><a href="${addressUrl(marker.from)}" target="_blank" rel="noopener noreferrer">${escapeHtml(shortAddress(marker.from))}</a><br>→ <a href="${addressUrl(marker.to)}" target="_blank" rel="noopener noreferrer">${escapeHtml(shortAddress(marker.to))}</a></td>
            <td><a href="${txUrl(marker.txHash)}" target="_blank" rel="noopener noreferrer">${escapeHtml(shortHash(marker.txHash))} ↗</a></td>
            <td>${escapeHtml(marker.note || '—')}</td>
          </tr>
        `).join('')}</tbody>
      </table>
    </section>
  ` : '';

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>FlowScope 追踪报告 · ${escapeHtml(shortAddress(source.address || source.txHash))}</title>
  <style>
    :root { color-scheme: light; --ink:#14251f; --muted:#61716a; --line:#dce5df; --green:#126345; --soft:#f2f7f4; }
    * { box-sizing:border-box; }
    body { margin:0; background:#eef3f0; color:var(--ink); font:14px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif; }
    main { max-width:1180px; margin:32px auto; padding:42px; background:#fff; border:1px solid var(--line); border-radius:18px; }
    h1 { margin:0 0 6px; font-size:30px; letter-spacing:-.03em; }
    h2 { margin:34px 0 12px; padding-top:22px; border-top:1px solid var(--line); font-size:20px; }
    h3 { margin:22px 0 8px; font-size:15px; }
    p { margin:7px 0; }
    a { color:var(--green); text-decoration:none; }
    a:hover { text-decoration:underline; }
    code { word-break:break-all; }
    .eyebrow { color:var(--green); font-size:11px; font-weight:800; letter-spacing:.16em; }
    .sub { color:var(--muted); }
    .meta { display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:12px; margin:24px 0; }
    .meta div { padding:14px 16px; background:var(--soft); border-radius:10px; }
    .meta span { display:block; color:var(--muted); font-size:12px; }
    .meta strong { display:block; margin-top:3px; word-break:break-all; }
    .notice { padding:14px 16px; background:#fff8e8; border-left:3px solid #c68b24; border-radius:6px; color:#664b1d; }
    .disclaimer { margin-top:28px; padding:18px; background:var(--soft); border-radius:10px; color:var(--muted); font-size:13px; }
    table { width:100%; border-collapse:collapse; margin:12px 0 22px; font-size:12px; }
    th,td { padding:11px 10px; border-bottom:1px solid var(--line); text-align:left; vertical-align:top; }
    th { background:var(--soft); color:var(--muted); font-size:11px; text-transform:uppercase; letter-spacing:.05em; }
    td { word-break:break-word; }
    tr:last-child td { border-bottom:0; }
    .amount-marker-badge { display:inline-flex; align-items:center; padding:2px 7px; border-radius:999px; font-size:10px; font-weight:700; white-space:nowrap; background:#eef1ef; color:#4b5d54; }
    .amount-marker-badge.marker-review { background:#fff4d8; color:#7a5612; }
    .amount-marker-badge.marker-watch { background:#e8f1ff; color:#285b9d; }
    .amount-marker-badge.marker-risk { background:#fdeceb; color:#a13b32; }
    .amount-marker-badge.marker-verified { background:#e4f6ed; color:#176344; }
    .report-marker-note { display:inline-block; max-width:190px; margin-top:5px; color:#4f5f57; white-space:normal; }
    @media (max-width:760px) { main { margin:0; padding:22px 16px; border-radius:0; } table { display:block; overflow-x:auto; white-space:nowrap; } }
    @media print { body { background:#fff; } main { margin:0; padding:0; border:0; } a { color:inherit; } h2 { break-before:auto; } table { break-inside:auto; } tr { break-inside:avoid; } }
  </style>
</head>
<body>
<main>
  <div class="eyebrow">FLOWSCOPE · VERIFIABLE CHAIN RECORD</div>
  <h1>TRON 资产流向追踪报告</h1>
  <p class="sub">生成时间：${escapeHtml(generated)} · 网络：${escapeHtml(state.network === 'nile' ? 'Nile 测试网' : 'TRON 主网')}</p>

  <div class="meta">
    <div><span>查询对象</span><strong>${escapeHtml(sourceLabel)}</strong></div>
    <div><span>扫描范围</span><strong>${escapeHtml(scan.direction === 'in' ? '来源回溯' : scan.direction === 'out' ? '去向追踪' : '单笔交易')} · ${scan.depth || 1} 层</strong></div>
    <div><span>图谱规模</span><strong>${nodes.length} 个地址 · ${edges.length} 笔转移</strong></div>
    <div><span>扫描覆盖</span><strong>${scan.scannedAddresses ?? '单笔交易'}${scan.truncated ? ' · 已达上限，部分分支未展开' : ''}</strong></div>
  </div>

  <p><b>覆盖说明：</b>${escapeHtml(scan.note || '仅使用本次接口返回的链上记录。')}${coverageDetail ? ` <b>${escapeHtml(coverageDetail)}</b>` : ''}</p>
  ${warnings.length ? `<div class="notice"><b>数据警告：</b><br>${warnings.map((warning) => escapeHtml(warning)).join('<br>')}</div>` : ''}

  ${pathSection}

  ${markerSection}

  <section>
    <h2>图谱全部转移记录</h2>
    <p class="sub">以下交易哈希和地址均可点击前往 Tronscan 核验。金额保留链上原始精度对应的格式化结果；不同资产不应直接相加。</p>
    <table>
      <thead><tr><th>#</th><th>时间</th><th>资产数量</th><th>发送方 → 接收方</th><th>交易核验</th><th>合约 / 资产</th><th>本地标记</th></tr></thead>
      <tbody>${reportTransferRows(edges)}</tbody>
    </table>
  </section>

  <div class="disclaimer">
    <b>分析边界与免责声明</b><br>
    本报告仅整理本次扫描所获得的 TRX / TRC10 / TRC20 及节点已返回的内部转账记录，不包含完整历史、所有合约内部调用、跨链桥及交易所内部账本。
    “未找到路径”不等于链上不存在路径；“路径可达”也不代表该路径上的所有地址由同一主体控制，或目标地址是最终受益人。
    本报告不识别地址背后的现实身份，不构成法律、审计或投资结论。请以链上原始交易和区块浏览器数据为准。<br>
    “本地标记”是使用者保存在本机浏览器中的备注和自定义标签，未写入区块链，也不是官方风险认定；清除浏览器数据可能导致标记丢失。
  </div>
</main>
</body>
</html>`;
}

function exportReportHtml() {
  const snapshot = graphSnapshot();
  if (!snapshot || !snapshot.edges.length) {
    showToast('当前没有可写入报告的链上记录');
    return;
  }
  const html = buildReportHtml(snapshot);
  downloadText(html, 'text/html;charset=utf-8', 'report.html');
  showToast('追踪报告已导出，可在浏览器打开或打印为 PDF');
}

function exportCsv() {
  const transfers = currentTransfers();
  if (!transfers.length) {
    showToast('当前没有可导出的转账明细');
    return;
  }

  const headers = [
    '时间', '交易哈希', '方向', '资产类型', '合约地址', 'TRC10 ID', '记录来源', '资产符号',
    '数量（格式化）', '数量（原始值）', '精度', '发送方', '接收方', '区块', '状态', '网络',
    '本地标签', '本地备注',
  ];
  const rows = transfers.map((transfer) => {
    const amount = formatAmount(transfer.value, transfer.decimals);
    const marker = amountMarkerFor(transfer);
    return [
      dateParts(transfer.timestamp)?.full || '',
      transfer.txHash,
      transfer.direction || 'neutral',
      transfer.kind || transfer.asset || '',
      transfer.contract || '',
      transfer.assetId || '',
      originLabel(transfer),
      assetSymbol(transfer),
      amount,
      transfer.value,
      transfer.decimals ?? '',
      transfer.from,
      transfer.to,
      transfer.blockNumber || '',
      transfer.status || '',
      state.network,
      marker ? markerLabel(marker) : '',
      marker?.note || '',
    ];
  });

  const quote = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const csv = `\ufeff${[headers, ...rows].map((row) => row.map(quote).join(',')).join('\r\n')}`;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  anchor.href = url;
  anchor.download = `tron-flow-${state.kind}-${stamp}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`已导出 ${transfers.length} 条明细`);
}

function resetHome(event) {
  event?.preventDefault();
  state.requestSeq += 1;
  state.kind = null;
  state.tx = null;
  state.overview = null;
  state.recovery = null;
  state.address = null;
  state.trace = null;
  state.graphData = null;
  state.pathAnalysis = null;
  state.activePathIndex = 0;
  state.lastQuery = '';
  state.selectedAddress = null;
  $('searchInput').value = '';
  $('nodeInspector').hidden = true;
  setSearchBusy(false);
  setView('empty');
  updateQueryUrl('');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function bindEvents() {
  $('searchForm').addEventListener('submit', (event) => {
    event.preventDefault();
    runQuery($('searchInput').value);
  });

  $('sampleTx').addEventListener('click', () => {
    state.network = 'mainnet';
    updateNetworkButtons();
    runQuery(SAMPLE_TX);
  });

  $('sampleAddress').addEventListener('click', () => {
    state.network = 'mainnet';
    updateNetworkButtons();
    runQuery(SAMPLE_ADDRESS);
  });

  document.querySelectorAll('[data-network]').forEach((button) => {
    button.addEventListener('click', async () => {
      const next = button.dataset.network;
      if (next === state.network) return;
      state.network = next;
      updateNetworkButtons();
      updateQueryUrl(state.lastQuery);
      if (state.lastQuery) await runQuery(state.lastQuery);
    });
  });

  $('retryBtn').addEventListener('click', () => {
    runQuery(state.lastQuery || $('searchInput').value);
  });

  $('dismissErrorBtn').addEventListener('click', resetHome);
  $('homeLink').addEventListener('click', resetHome);
  $('applyTraceBtn').addEventListener('click', () => runTrace());
  $('checkRecoveryBtn').addEventListener('click', loadRecoveryStatus);
  $('recoveryContent').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-recovery-action]');
    if (!button) return;
    if (button.dataset.recoveryAction === 'retry') await loadRecoveryStatus();
    if (button.dataset.recoveryAction === 'copy-address') {
      await copyText(state.address, '地址已复制');
    }
  });
  $('exportCsvBtn').addEventListener('click', exportCsv);
  $('exportJsonBtn').addEventListener('click', exportGraphJson);
  $('exportReportBtn').addEventListener('click', exportReportHtml);
  $('findPathBtn').addEventListener('click', () => analyzePath());
  $('clearPathBtn').addEventListener('click', clearPathAnalysis);
  $('pathTarget').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      analyzePath();
    }
  });
  $('pathResults').addEventListener('click', (event) => {
    const markerButton = event.target.closest('[data-path-hop-index]');
    if (markerButton) {
      const path = state.pathAnalysis?.paths?.[state.activePathIndex];
      const hop = path?.hops?.[Number(markerButton.dataset.pathHopIndex)];
      if (hop) openMarkerDialog({ transfer: hop });
      return;
    }
    const tab = event.target.closest('[data-path-index]');
    if (tab) selectObservedPath(Number(tab.dataset.pathIndex));
  });
  $('showMoreRowsBtn').addEventListener('click', () => {
    state.tableLimit += 20;
    renderTablePage();
  });

  $('graphContainer').addEventListener('click', (event) => {
    const retry = event.target.closest('[data-graph-action="retry-trace"]');
    if (retry) {
      runTrace();
      return;
    }
    const node = event.target.closest('[data-node]');
    if (node) selectNode(node.dataset.node);
  });

  $('nodeInspector').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-node-action]');
    if (!button || !state.selectedAddress) return;
    const action = button.dataset.nodeAction;
    const address = state.selectedAddress;
    if (action === 'copy') await copyText(address, '地址已复制');
    if (action === 'query') await loadAddress(address);
    if (action === 'out') {
      if (state.kind === 'address' && address === state.address) {
        $('traceDirection').value = 'out';
        await runTrace();
      } else {
        await loadAddress(address, { direction: 'out' });
      }
    }
    if (action === 'in') {
      if (state.kind === 'address' && address === state.address) {
        $('traceDirection').value = 'in';
        await runTrace();
      } else {
        await loadAddress(address, { direction: 'in' });
      }
    }
    if (action === 'target') analyzePath(address);
    if (action === 'close') {
      state.selectedAddress = null;
      document.querySelectorAll('.graph-node').forEach((node) => node.classList.remove('is-selected'));
      $('nodeInspector').hidden = true;
    }
  });

  $('transferRows').addEventListener('click', async (event) => {
    const markerButton = event.target.closest('[data-mark-transfer-index]');
    if (markerButton) {
      const transfer = state.tableTransfers[Number(markerButton.dataset.markTransferIndex)];
      if (transfer) openMarkerDialog({ transfer });
      return;
    }
    const addressButton = event.target.closest('[data-address]');
    if (addressButton) {
      await loadAddress(addressButton.dataset.address);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const txButton = event.target.closest('[data-tx]');
    if (txButton) {
      await loadTransaction(txButton.dataset.tx);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });

  $('markerLibraryBtn').addEventListener('click', () => openMarkerDialog());
  $('markSpecifiedTxBtn').addEventListener('click', () => openMarkerDialog({ txHash: '' }));
  $('closeMarkerDialogBtn').addEventListener('click', closeMarkerDialog);
  $('loadMarkerTxBtn').addEventListener('click', lookupMarkerTransaction);
  $('markerTxHash').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      lookupMarkerTransaction();
    }
  });
  $('markerTransferSelect').addEventListener('change', (event) => selectMarkerCandidate(event.target.value));
  $('markerNoteInput').addEventListener('input', (event) => {
    $('markerNoteCount').textContent = `${event.target.value.length} / 500`;
  });
  $('markerEditForm').addEventListener('submit', saveAmountMarker);
  $('deleteMarkerBtn').addEventListener('click', () => {
    if (state.markerSelectedKey) deleteAmountMarker(state.markerSelectedKey);
  });
  $('markerLibraryList').addEventListener('click', (event) => {
    const deleteButton = event.target.closest('[data-marker-delete-key]');
    if (deleteButton) {
      deleteAmountMarker(deleteButton.dataset.markerDeleteKey);
      return;
    }
    const editButton = event.target.closest('[data-marker-edit-key]');
    if (editButton) editAmountMarker(editButton.dataset.markerEditKey);
  });

  document.querySelector('[data-copy-target="addressFull"]').addEventListener('click', () => {
    copyText($('addressFull').textContent, '完整地址已复制');
  });
}

function init() {
  bindEvents();
  const params = new URLSearchParams(window.location.search);
  const network = params.get('network');
  if (network === 'nile' || network === 'mainnet') state.network = network;
  updateNetworkButtons();
  const query = params.get('q');
  if (query) {
    $('searchInput').value = query;
    runQuery(query);
  }
}

init();
