'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { getRuntime } = require('./runtimes');

const MAX_OUTPUT_BYTES = 1024 * 1024; // 单次执行输出上限 1MB
const BUILD_TIMEOUT_MS = 20000; // 编译阶段超时
const DEFAULT_TIMEOUT_MS = 10000;
const MAX_TIMEOUT_MS = 30000;

// id -> 正在运行的子进程，供“停止”接口使用
const processes = new Map();

/**
 * 仅保留运行程序所必需的环境变量，避免把宿主敏感信息透传给用户脚本
 */
function safeEnv() {
  const keep = [
    'PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ', 'TMPDIR',
    'SYSTEMROOT', 'SystemRoot', 'COMSPEC', 'USERPROFILE',
  ];
  const env = {};
  for (const key of keep) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return env;
}

function killGroup(child) {
  if (!child || child.pid === undefined || child.exitCode !== null) return;
  try {
    // detached 模式下子进程是新进程组组长，负 pid 杀掉整组
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      /* 进程可能已退出 */
    }
  }
}

function getProcess(id) {
  return processes.get(id) || null;
}

/**
 * 运行单个进程步骤（编译或执行），通过 onEvent 实时回传输出
 */
function spawnStep(step, { id, timeoutMs, stdin, onEvent }) {
  return new Promise((resolve) => {
    const child = spawn(step.cmd, step.args, {
      cwd: step.cwd,
      env: safeEnv(),
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    processes.set(id, child);

    let outputBytes = 0;
    let truncated = false;
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      onEvent({
        type: 'system',
        level: 'error',
        message: `超时（>${timeoutMs / 1000}s），进程已被强制终止`,
      });
      killGroup(child);
    }, timeoutMs);

    const pump = (stream, type) => {
      stream.on('data', (chunk) => {
        if (truncated) return;
        outputBytes += chunk.length;
        if (outputBytes > MAX_OUTPUT_BYTES) {
          truncated = true;
          onEvent({
            type: 'system',
            level: 'warn',
            message: `输出超过 ${MAX_OUTPUT_BYTES / 1024 / 1024}MB 上限，已截断并终止进程`,
          });
          killGroup(child);
          return;
        }
        onEvent({ type, data: chunk.toString('utf8') });
      });
    };
    pump(child.stdout, 'stdout');
    pump(child.stderr, 'stderr');

    if (stdin) child.stdin.write(stdin);
    child.stdin.end();

    child.on('error', (err) => {
      clearTimeout(timer);
      processes.delete(id);
      onEvent({ type: 'system', level: 'error', message: `进程启动失败：${err.message}` });
      resolve({ code: -1, signal: null, timedOut, truncated });
    });

    child.on('close', (code, signal) => {
      clearTimeout(timer);
      processes.delete(id);
      resolve({ code, signal, timedOut, truncated });
    });
  });
}

/**
 * 执行一次代码运行请求
 * @param {{language:string, code:string, stdin:string, timeoutMs?:number}} payload
 * @param {(event:object)=>void} send SSE 事件回调
 */
async function execute(payload, send) {
  const { language, code, stdin } = payload;
  const timeoutMs = Math.min(
    MAX_TIMEOUT_MS,
    Math.max(1000, Number(payload.timeoutMs) || DEFAULT_TIMEOUT_MS),
  );

  const runtime = getRuntime(language);
  const id = crypto.randomUUID();
  const startedAt = Date.now();
  send({ type: 'start', id, language });

  if (!runtime || !runtime.available) {
    send({ type: 'system', level: 'error', message: `运行时「${language}」在当前服务器上不可用` });
    send({ type: 'end', durationMs: 0, exitCode: -1, phase: 'init' });
    return;
  }

  // 每次执行使用独立临时工作目录，结束后清理
  const workdir = path.join(os.tmpdir(), 'code-runner', id);
  fs.mkdirSync(workdir, { recursive: true });
  fs.writeFileSync(path.join(workdir, runtime.filename), code);

  let exitCode = -1;
  let phase = 'run';
  try {
    if (runtime.build) {
      phase = 'build';
      const buildStep = runtime.build(workdir);
      send({
        type: 'system',
        level: 'info',
        message: `$ ${buildStep.cmd} ${buildStep.args.join(' ')}`,
      });
      const buildResult = await spawnStep(buildStep, {
        id,
        timeoutMs: BUILD_TIMEOUT_MS,
        stdin: null,
        onEvent: send,
      });
      if (buildResult.timedOut || buildResult.code !== 0) {
        if (buildResult.timedOut) {
          send({ type: 'system', level: 'error', message: '编译超时' });
        } else {
          send({ type: 'system', level: 'error', message: `编译失败，退出码 ${buildResult.code}` });
        }
        send({
          type: 'end',
          durationMs: Date.now() - startedAt,
          exitCode: buildResult.code ?? -1,
          phase,
        });
        return;
      }
      send({ type: 'system', level: 'info', message: '编译成功，开始运行…' });
    }

    phase = 'run';
    const runStep = runtime.run(workdir);
    send({
      type: 'system',
      level: 'info',
      message: `$ ${runStep.cmd} ${runStep.args.join(' ')}`.trim(),
    });
    const result = await spawnStep(runStep, {
      id,
      timeoutMs,
      stdin: stdin || '',
      onEvent: send,
    });

    if (result.signal && !result.timedOut) {
      send({ type: 'system', level: 'warn', message: `进程被信号 ${result.signal} 终止` });
    }
    exitCode = result.code ?? (result.signal ? 128 : -1);
    send({
      type: 'end',
      durationMs: Date.now() - startedAt,
      exitCode,
      timedOut: result.timedOut,
      phase,
    });
  } catch (err) {
    send({ type: 'system', level: 'error', message: `执行异常：${err.message}` });
    send({ type: 'end', durationMs: Date.now() - startedAt, exitCode: -1, phase });
  } finally {
    fs.rmSync(workdir, { recursive: true, force: true });
    // 父目录仅在为空时移除；并发执行期间会因非空而跳过
    try {
      fs.rmdirSync(path.join(os.tmpdir(), 'code-runner'));
    } catch {
      /* 并发执行中或无权限，忽略 */
    }
  }
}

module.exports = { execute, getProcess, killGroup };
