'use strict';

const STORAGE_KEY = 'codeRunner.v1';

const state = {
  runtimes: [],
  current: null,
  editor: null,
  monaco: null,
  running: false,
  executionId: null,
  theme: 'dark',
};

const $ = (id) => document.getElementById(id);

function storage() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
  } catch {
    return {};
  }
}

function saveStorage(patch) {
  const data = Object.assign(storage(), patch);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

/* ---------------- Monaco 初始化 ---------------- */

function initMonaco() {
  window.require.config({ paths: { vs: '/vendor/monaco/vs' } });
  window.require(['vs/editor/editor.main'], (monaco) => {
    state.monaco = monaco;
    monaco.editor.defineTheme('runner-dark', {
      base: 'vs-dark',
      inherit: true,
      rules: [],
      colors: {
        'editor.background': '#1e222d',
        'editor.lineHighlightBackground': '#262b38',
      },
    });
    monaco.editor.defineTheme('runner-light', {
      base: 'vs',
      inherit: true,
      rules: [],
      colors: {
        'editor.background': '#ffffff',
      },
    });

    state.editor = monaco.editor.create($('editor'), {
      value: '',
      language: 'python',
      theme: state.theme === 'dark' ? 'runner-dark' : 'runner-light',
      fontSize: 14,
      fontFamily: "'JetBrains Mono', 'Fira Code', Consolas, 'Courier New', monospace",
      minimap: { enabled: false },
      automaticLayout: true,
      scrollBeyondLastLine: false,
      tabSize: 4,
      insertSpaces: true,
      renderWhitespace: 'selection',
      smoothScrolling: true,
    });

    state.editor.addCommand(
      monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter,
      () => runCode(),
    );

    // 输入内容防抖持久化
    let saveTimer = null;
    state.editor.onDidChangeModelContent(() => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(persistCurrent, 500);
    });

    bootstrap();
  });
}

/* ---------------- 启动数据 ---------------- */

async function fetchRuntimes() {
  const resp = await fetch('/api/runtimes');
  const data = await resp.json();
  state.runtimes = data.runtimes;
}

function renderRuntimeBadges() {
  $('runtimeBadges').innerHTML = '';
  for (const rt of state.runtimes) {
    const badge = document.createElement('span');
    badge.className = `runtime-badge ${rt.available ? 'online' : ''}`;
    badge.title = rt.available ? rt.version : '未检测到运行时';
    badge.innerHTML = `<span class="dot"></span>${rt.label}${rt.available ? '' : '（不可用）'}`;
    $('runtimeBadges').appendChild(badge);
  }
}

function renderLanguageOptions() {
  const select = $('langSelect');
  select.innerHTML = '';
  for (const rt of state.runtimes) {
    const opt = document.createElement('option');
    opt.value = rt.id;
    opt.textContent = rt.available ? rt.label : `${rt.label}（未检测到运行时）`;
    opt.disabled = !rt.available;
    select.appendChild(opt);
  }
}

function bootstrap() {
  renderRuntimeBadges();
  renderLanguageOptions();

  const saved = storage();
  state.theme = saved.theme === 'light' ? 'light' : 'dark';
  applyTheme(false);

  const preferred = saved.language;
  const firstAvailable = state.runtimes.find((r) => r.available) || state.runtimes[0];
  const target = state.runtimes.find((r) => r.id === preferred && r.available) || firstAvailable;
  switchLanguage(target.id, true);

  if (saved.stdin) $('stdin').value = saved.stdin;
  if (saved.timeoutMs) $('timeoutSelect').value = String(saved.timeoutMs);

  bindEvents();
}

/* ---------------- 语言切换 / 片段 ---------------- */

function persistCurrent() {
  if (!state.current || !state.editor) return;
  const saved = storage();
  const snippets = saved.snippets || {};
  snippets[state.current.id] = state.editor.getValue();
  saveStorage({ snippets });
}

function switchLanguage(langId, initial) {
  if (!initial && state.current) persistCurrent();

  const rt = state.runtimes.find((r) => r.id === langId);
  if (!rt) return;
  state.current = rt;

  $('langSelect').value = rt.id;
  $('editorTitle').textContent = rt.filename;
  $('editorHint').textContent = rt.version || rt.label;

  const model = state.monaco.editor.createModel(
    getSnippet(rt),
    rt.monacoLang,
  );
  const oldModel = state.editor.getModel();
  state.editor.setModel(model);
  if (oldModel) oldModel.dispose();

  saveStorage({ language: rt.id });
}

function getSnippet(rt) {
  const saved = storage();
  const snippets = saved.snippets || {};
  if (typeof snippets[rt.id] === 'string') return snippets[rt.id];
  return rt.sample;
}

/* ---------------- 控制台 ---------------- */

function clearConsole(placeholder) {
  const el = $('console');
  el.innerHTML = '';
  if (placeholder) {
    const span = document.createElement('span');
    span.className = 'placeholder';
    span.textContent = placeholder;
    el.appendChild(span);
  }
}

function appendOutput(text, className) {
  const el = $('console');
  const placeholder = el.querySelector('.placeholder');
  if (placeholder) placeholder.remove();

  const span = document.createElement('span');
  span.className = className;
  span.textContent = text;
  el.appendChild(span);
  el.scrollTop = el.scrollHeight;
}

function appendSystem(message, level) {
  appendOutput(`${message}\n`, `line-system level-${level || 'info'}`);
}

function setExitChip(kind, text) {
  const chip = $('exitChip');
  chip.className = `chip chip-${kind}`;
  chip.textContent = text;
}

/* ---------------- 执行 ---------------- */

async function runCode() {
  if (state.running) return;
  if (!state.current || !state.current.available) {
    appendSystem('当前语言运行时不可用，请先在服务器安装对应环境。', 'error');
    return;
  }

  persistCurrent();
  saveStorage({
    stdin: $('stdin').value,
    timeoutMs: Number($('timeoutSelect').value),
  });

  state.running = true;
  $('runBtn').disabled = true;
  $('stopBtn').disabled = false;
  $('statusText').textContent = '正在执行…';
  setExitChip('running', '运行中');
  $('durationText').textContent = '';
  clearConsole();
  switchTab('console');

  const payload = {
    language: state.current.id,
    code: state.editor.getValue(),
    stdin: $('stdin').value,
    timeoutMs: Number($('timeoutSelect').value),
  };

  let resp;
  try {
    resp = await fetch('/api/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    finishRun();
    appendSystem(`无法连接服务器：${err.message}`, 'error');
    setExitChip('fail', '连接失败');
    return;
  }

  if (!resp.ok || !resp.body) {
    finishRun();
    appendSystem(`服务器返回错误：HTTP ${resp.status}`, 'error');
    setExitChip('fail', '请求失败');
    return;
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const frames = buffer.split('\n\n');
      buffer = frames.pop();
      for (const frame of frames) {
        const line = frame.split('\n').find((l) => l.startsWith('data: '));
        if (!line) continue;
        try {
          handleEvent(JSON.parse(line.slice(6)));
        } catch (e) {
          appendSystem(`事件解析失败：${e.message}`, 'warn');
        }
      }
    }
  } catch (err) {
    appendSystem(`读取输出流中断：${err.message}`, 'error');
  } finally {
    finishRun();
  }
}

function handleEvent(event) {
  switch (event.type) {
    case 'start':
      state.executionId = event.id;
      appendSystem(`▶ 开始执行（任务 ${event.id.slice(0, 8)}）`, 'info');
      break;
    case 'stdout':
      appendOutput(event.data, 'line-stdout');
      break;
    case 'stderr':
      appendOutput(event.data, 'line-stderr');
      break;
    case 'system':
      appendSystem(event.message, event.level || 'info');
      break;
    case 'end':
      $('durationText').textContent = `耗时 ${event.durationMs} ms`;
      if (event.exitCode === 0) {
        setExitChip('ok', `成功 · 退出码 0${event.phase === 'build' ? '（编译阶段）' : ''}`);
        $('statusText').textContent = '执行完成';
      } else {
        setExitChip('fail', `失败 · 退出码 ${event.exitCode}`);
        $('statusText').textContent = event.timedOut ? '已超时终止' : '执行结束';
      }
      break;
    default:
      break;
  }
}

function finishRun() {
  state.running = false;
  state.executionId = null;
  $('runBtn').disabled = false;
  $('stopBtn').disabled = true;
  if ($('exitChip').className.includes('chip-running')) {
    setExitChip('idle', '就绪');
  }
  if (!$('statusText').textContent || $('statusText').textContent === '正在执行…') {
    $('statusText').textContent = '已结束';
  }
}

async function stopCode() {
  if (!state.executionId) return;
  $('statusText').textContent = '正在停止…';
  try {
    const resp = await fetch(`/api/stop/${state.executionId}`, { method: 'POST' });
    const data = await resp.json();
    if (!data.ok) appendSystem(data.message || '停止失败', 'warn');
  } catch (err) {
    appendSystem(`停止请求失败：${err.message}`, 'error');
  }
}

/* ---------------- 主题 / Tab / 事件 ---------------- */

function applyTheme(persist) {
  document.documentElement.dataset.theme = state.theme;
  $('themeBtn').textContent = state.theme === 'dark' ? '🌙' : '☀️';
  if (state.monaco && state.editor) {
    state.editor.updateOptions({
      theme: state.theme === 'dark' ? 'runner-dark' : 'runner-light',
    });
  }
  if (persist !== false) saveStorage({ theme: state.theme });
}

function switchTab(name) {
  document.querySelectorAll('.tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.tab === name);
  });
  $('tab-console').classList.toggle('hidden', name !== 'console');
  $('tab-stdin').classList.toggle('hidden', name !== 'stdin');
}

function bindEvents() {
  $('langSelect').addEventListener('change', (e) => switchLanguage(e.target.value, false));
  $('runBtn').addEventListener('click', runCode);
  $('stopBtn').addEventListener('click', stopCode);
  $('clearBtn').addEventListener('click', () => clearConsole('控制台已清空…'));
  $('themeBtn').addEventListener('click', () => {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    applyTheme();
  });

  document.querySelectorAll('.tab').forEach((t) => {
    t.addEventListener('click', () => switchTab(t.dataset.tab));
  });

  $('sampleBtn').addEventListener('click', () => {
    const current = state.editor.getValue().trim();
    if (current && current !== state.current.sample.trim()) {
      if (!window.confirm('载入示例将覆盖当前编辑器内容，确定继续？')) return;
    }
    state.editor.setValue(state.current.sample);
    persistCurrent();
  });

  $('saveBtn').addEventListener('click', () => {
    persistCurrent();
    $('statusText').textContent = '片段已保存到浏览器本地';
    setTimeout(() => {
      if ($('statusText').textContent === '片段已保存到浏览器本地') {
        $('statusText').textContent = '';
      }
    }, 2500);
  });

  $('stdin').addEventListener('input', () => saveStorage({ stdin: $('stdin').value }));
  $('timeoutSelect').addEventListener('change', () =>
    saveStorage({ timeoutMs: Number($('timeoutSelect').value) }),
  );

  // 编辑器外的快捷键兜底
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      runCode();
    }
  });
}

/* ---------------- 入口 ---------------- */

fetchRuntimes().then(initMonaco).catch((err) => {
  document.body.insertAdjacentHTML(
    'beforeend',
    `<div style="padding:24px;color:#f87171;font-family:monospace">初始化失败：${err.message}</div>`,
  );
});
