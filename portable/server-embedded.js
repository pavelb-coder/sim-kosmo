'use strict';

/**
 * Встроенный HTTP-сервер «КосмоЛаб» для портативной сборки.
 *
 * Этот файл не запускается напрямую: `portable/build-portable.mjs` подставляет
 * в начало карту файлов сайта (`__COSMOLAB_FILES__`), после чего скрипт
 * упаковывается в один исполняемый файл вместе с самим Node.js (Node SEA).
 *
 * Отличия от server.js:
 *  - статика берётся не с диска, а из памяти (внутри .exe), поэтому рядом
 *    с исполняемым файлом не нужно ничего раскладывать;
 *  - порт по умолчанию 8086, при занятости берётся следующий свободный;
 *  - браузер открывается автоматически (отключается флагом --no-open).
 */

const http = require('http');
const os = require('os');
const { exec } = require('child_process');
const { URL } = require('url');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.cosmolab': 'application/json; charset=utf-8'
};

/** Расшифрованная карта файлов: путь -> Buffer. */
const FILES = new Map();
for (const [pathname, base64] of Object.entries(__COSMOLAB_FILES__)) {
  FILES.set(pathname, Buffer.from(base64, 'base64'));
}

const VERSION = __COSMOLAB_VERSION__;

function parseArgs(argv) {
  const options = { port: Number(process.env.PORT) || 8086, open: true, host: process.env.HOST || '0.0.0.0' };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === '--port' || arg === '-p') && argv[i + 1]) {
      options.port = Number(argv[++i]);
    } else if (arg === '--host') {
      options.host = String(argv[++i] || options.host);
    } else if (arg === '--open' || arg === '-o') {
      options.open = true;
    } else if (arg === '--no-open') {
      options.open = false;
    } else if (arg === '--version' || arg === '-v') {
      console.log(`КосмоЛаб ${VERSION} (portable, Node ${process.version})`);
      process.exit(0);
    } else if (arg === '--help' || arg === '-h') {
      console.log([
        'КосмоЛаб — встроенный сервер виртуальных лабораторий',
        '',
        'Использование: CosmoLab.exe [параметры]',
        '  --port, -p <номер>   порт (по умолчанию 8086)',
        '  --host <адрес>       адрес прослушивания (по умолчанию 0.0.0.0)',
        '  --open               открыть браузер (по умолчанию)',
        '  --no-open            не открывать браузер',
        '  --version, -v        версия',
        '  --help, -h           эта справка'
      ].join('\n'));
      process.exit(0);
    }
  }

  return options;
}

function localIPv4List() {
  const result = [];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        result.push(net.address);
      }
    }
  }
  return result;
}

function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      exec(`cmd /c start "" "${url}"`);
    } else if (process.platform === 'darwin') {
      exec(`open "${url}"`);
    } else if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) {
      exec(`xdg-open "${url}"`);
    }
  } catch {
    // Браузер можно открыть вручную — адрес выводится в консоль.
  }
}

function resolvePathname(rawUrl) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(rawUrl, 'http://localhost').pathname);
  } catch {
    return null;
  }

  if (pathname === '/' || pathname === '/lab' || pathname === '/lab.html') {
    pathname = '/index.html';
  }
  if (pathname.includes('..')) {
    return null;
  }

  return pathname;
}

function createHandler() {
  return (req, res) => {
    const pathname = resolvePathname(req.url || '/');
    if (pathname === null) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    const headers = { 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' };

    if (req.method === 'HEAD') {
      const exists = FILES.has(pathname);
      res.writeHead(exists ? 200 : 404, headers);
      res.end();
      return;
    }

    let data = FILES.get(pathname);
    let ext = pathname.slice(pathname.lastIndexOf('.')).toLowerCase();

    // Неизвестный путь — отдаём index.html (маршрутизация платформы в браузере).
    if (!data) {
      data = FILES.get('/index.html');
      ext = '.html';
      if (!data) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
    }

    res.writeHead(200, {
      ...headers,
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': data.length
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  };
}

function start(port, host, attempt = 0) {
  const server = http.createServer(createHandler());

  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE' && attempt < 10) {
      const next = port + 1;
      console.log(`  Порт ${port} занят — пробую ${next}…`);
      start(next, host, attempt + 1);
      return;
    }
    console.error('Не удалось запустить сервер:', error.message);
    process.exitCode = 1;
  });

  server.listen(port, host, () => {
    const url = `http://localhost:${port}`;
    console.log('');
    console.log('====================================================');
    console.log(`  КосмоЛаб ${VERSION} — портативная версия (Node ${process.version})`);
    console.log(`  Локальный адрес:   ${url}`);
    for (const ip of localIPv4List()) {
      console.log(`  В локальной сети:  http://${ip}:${port}`);
    }
    console.log('  Остановка: Ctrl + C (или закройте это окно)');
    console.log('====================================================');
    console.log('');

    if (options.open) {
      openBrowser(url);
    }
  });
}

const options = parseArgs(process.argv.slice(2));

if (!Number.isFinite(options.port) || options.port < 1 || options.port > 65535) {
  console.error('Некорректный порт. Пример: CosmoLab.exe --port 8086');
  process.exit(1);
}

start(options.port, options.host);
