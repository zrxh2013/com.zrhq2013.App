'use strict';

const path = require('path');
const express = require('express');
const { DEFINITIONS } = require('./lib/runtimes');
const executor = require('./lib/executor');

const app = express();
app.use(express.json({ limit: '2mb' }));

// 静态资源：前端页面 + 本地 Monaco 编辑器（离线可用）
app.use(express.static(path.join(__dirname, 'public')));
app.use(
  '/vendor/monaco',
  express.static(path.join(__dirname, 'node_modules', 'monaco-editor', 'min')),
);

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// 返回各语言运行时的可用状态与版本
app.get('/api/runtimes', (_req, res) => {
  res.json({
    runtimes: DEFINITIONS.map((r) => ({
      id: r.id,
      label: r.label,
      filename: r.filename,
      monacoLang: r.monacoLang,
      available: r.available,
      version: r.version,
      sample: r.sample,
    })),
  });
});

// 执行代码：POST + SSE 流式返回 stdout/stderr/系统事件/结束状态
app.post('/api/execute', async (req, res) => {
  const body = req.body || {};
  const { language } = body;
  const code = typeof body.code === 'string' ? body.code : '';
  const stdin = typeof body.stdin === 'string' ? body.stdin : '';
  const timeoutMs = Number(body.timeoutMs) || undefined;

  if (!language) {
    return res.status(400).json({ error: '缺少 language 参数' });
  }

  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();

  const send = (event) => {
    if (!res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  // 客户端断开时尽量杀掉仍在运行的进程
  req.on('close', () => {
    // executor 内部 Map 会在进程结束后自动清理，这里不做强制处理，
    // 停止动作由 /api/stop 显式触发，避免误杀共享进程组。
  });

  try {
    await executor.execute({ language, code, stdin, timeoutMs }, send);
  } catch (err) {
    send({ type: 'system', level: 'error', message: `服务器内部错误：${err.message}` });
    send({ type: 'end', durationMs: 0, exitCode: -1, phase: 'unknown' });
  } finally {
    res.end();
  }
});

// 停止指定执行任务
app.post('/api/stop/:id', (req, res) => {
  const child = executor.getProcess(req.params.id);
  if (!child) {
    return res.json({ ok: false, message: '没有找到正在运行的进程（可能已结束）' });
  }
  executor.killGroup(child);
  res.json({ ok: true });
});

const BASE_PORT = Number(process.env.PORT) || 3000;

function listen(port, remaining) {
  const server = app.listen(port, () => {
    console.log(`CodeRunner 已启动： http://localhost:${port}`);
  });
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && remaining > 0) {
      console.log(`端口 ${port} 被占用，尝试 ${port + 1} …`);
      listen(port + 1, remaining - 1);
    } else {
      throw err;
    }
  });
}

listen(BASE_PORT, 10);
