import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TronApiError,
  normalizeNetwork,
  normalizeAddress,
  getAddressOverview,
  getRecoveryStatus,
  getTransaction,
  traceAddress,
} from './lib/tron.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, 'public');
const port = Number(process.env.PORT) || 8899;
const host = process.env.HOST || '0.0.0.0';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  response.end(body);
}

async function readJsonBody(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16_384) {
      throw new TronApiError('请求体过大', 413, 'BODY_TOO_LARGE');
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new TronApiError('请求体不是有效 JSON', 400, 'INVALID_JSON');
  }
}

async function serveStatic(request, response, pathname) {
  let relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  if (relativePath.includes('..')) {
    response.writeHead(400);
    response.end('Bad Request');
    return;
  }
  let filePath = path.join(publicDir, relativePath);
  if (!filePath.startsWith(publicDir)) {
    response.writeHead(403);
    response.end('Forbidden');
    return;
  }

  try {
    const stat = await fs.stat(filePath);
    if (stat.isDirectory()) filePath = path.join(filePath, 'index.html');
    const content = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    response.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ['.html', '.css', '.js'].includes(ext) ? 'no-cache' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    response.end(content);
  } catch (error) {
    if (error.code === 'ENOENT') {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('页面不存在');
      return;
    }
    throw error;
  }
}

async function handleApi(request, response, url) {
  const parts = url.pathname.split('/').filter(Boolean);
  // /api/health
  if (parts.length === 2 && parts[1] === 'health' && request.method === 'GET') {
    sendJson(response, 200, { ok: true, service: 'tron-flow-tracer', time: Date.now() });
    return;
  }

  // /api/tx/:hash
  if (parts.length === 3 && parts[1] === 'tx' && request.method === 'GET') {
    const network = normalizeNetwork(url.searchParams.get('network'));
    const result = await getTransaction(network, decodeURIComponent(parts[2]));
    sendJson(response, 200, result);
    return;
  }

  // /api/address/:address/recovery
  if (parts.length === 4 && parts[1] === 'address' && parts[3] === 'recovery' && request.method === 'GET') {
    const network = normalizeNetwork(url.searchParams.get('network'));
    const result = await getRecoveryStatus(network, decodeURIComponent(parts[2]));
    sendJson(response, 200, result);
    return;
  }

  // /api/address/:address
  if (parts.length === 3 && parts[1] === 'address' && request.method === 'GET') {
    const network = normalizeNetwork(url.searchParams.get('network'));
    const result = await getAddressOverview(network, decodeURIComponent(parts[2]));
    sendJson(response, 200, result);
    return;
  }

  // /api/trace
  if (parts.length === 2 && parts[1] === 'trace' && request.method === 'POST') {
    const body = await readJsonBody(request);
    const network = normalizeNetwork(body.network);
    if (!body.address) throw new TronApiError('缺少起始地址', 400, 'MISSING_ADDRESS');
    let asset = body.asset || 'all';
    if (asset !== 'all' && asset !== 'TRX' && asset !== 'TRC10' && !/^TRC10:\d+$/.test(asset)) {
      asset = normalizeAddress(asset);
      if (!asset) throw new TronApiError('资产合约地址或 TRC10 ID 无效', 400, 'INVALID_ASSET');
    }
    const result = await traceAddress(network, body.address, {
      depth: body.depth,
      branch: body.branch,
      direction: body.direction,
      asset,
    });
    sendJson(response, 200, result);
    return;
  }

  throw new TronApiError('接口不存在', 404, 'NOT_FOUND');
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      await handleApi(request, response, url);
    } else if (request.method === 'GET' || request.method === 'HEAD') {
      await serveStatic(request, response, decodeURIComponent(url.pathname));
    } else {
      response.writeHead(405);
      response.end('Method Not Allowed');
    }
  } catch (error) {
    if (response.headersSent) {
      response.end();
      return;
    }
    const status = error instanceof TronApiError ? error.status : 500;
    const code = error instanceof TronApiError ? error.code : 'INTERNAL_ERROR';
    if (status >= 500) console.error(`[${new Date().toISOString()}]`, error);
    sendJson(response, status, {
      error: {
        code,
        message: error.message || '服务器内部错误',
      },
    });
  }
});

server.listen(port, host, () => {
  console.log(`TRON Flow Tracer running at http://localhost:${port}`);
  console.log(`TronGrid API key: ${process.env.TRONGRID_API_KEY ? 'configured' : 'not set (public rate limits apply)'}`);
});
