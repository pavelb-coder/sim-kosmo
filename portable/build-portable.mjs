#!/usr/bin/env node
'use strict';

/**
 * Сборка портативного «КосмоЛаб»: один исполняемый файл со встроенным Node.js.
 *
 * Как это работает:
 *  1. Все файлы платформы (index.html, js/**, styles/**) кодируются в base64 и
 *     вместе с встроенным сервером (portable/server-embedded.js) складываются
 *     в один скрипт portable/bundle.js.
 *  2. `node --experimental-sea-config` превращает этот скрипт в SEA-блоб —
 *     двоичный payload, не зависящий от платформы.
 *  3. Блоб внедряется в официальный бинарник Node.js (node.exe для Windows или
 *     node для Linux) утилитой postject. На выходе — один файл, внутри которого
 *     и Node.js, и сам сайт: рядом ничего раскладывать не нужно.
 *
 * Запуск:
 *   node portable/build-portable.mjs                # Windows .exe + Linux-бинарник
 *   node portable/build-portable.mjs --target win   # только Windows
 *   node portable/build-portable.mjs --target linux # только Linux (для проверки)
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(HERE, '..');
const PORTABLE_DIR = HERE;
const RELEASE_DIR = path.join(ROOT, 'release');
const CACHE_DIR = path.join(PORTABLE_DIR, '.cache');
const BUNDLE = path.join(PORTABLE_DIR, 'bundle.js');
const SEA_CONFIG = path.join(PORTABLE_DIR, 'sea-config.json');
const SEA_BLOB = path.join(PORTABLE_DIR, 'sea-prep.blob');
const TEMPLATE = path.join(PORTABLE_DIR, 'server-embedded.js');

const SENTINEL_FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

/** Файлы платформы, которые попадают внутрь исполняемого файла. */
const RUNTIME_FILES = ['index.html'];
const RUNTIME_DIRS = ['js', 'styles'];

const MIME_EXTENSIONS = new Set([
  '.html', '.css', '.js', '.mjs', '.json', '.svg', '.png', '.jpg', '.jpeg',
  '.gif', '.ico', '.woff', '.woff2', '.txt', '.md', '.cosmolab'
]);

function log(message) {
  process.stdout.write(`${message}\n`);
}

function readVersion() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  return pkg.version;
}

function collectFiles() {
  const collected = [];

  const addFile = (absolute) => {
    const relative = '/' + path.relative(ROOT, absolute).split(path.sep).join('/');
    const ext = path.extname(absolute).toLowerCase();
    if (!MIME_EXTENSIONS.has(ext)) {
      return;
    }
    collected.push({ absolute, relative });
  };

  for (const file of RUNTIME_FILES) {
    addFile(path.join(ROOT, file));
  }

  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(absolute);
      } else if (entry.isFile()) {
        addFile(absolute);
      }
    }
  };

  for (const dir of RUNTIME_DIRS) {
    walk(path.join(ROOT, dir));
  }

  return collected;
}

function buildBundle(version) {
  const files = collectFiles();
  const map = {};

  for (const { absolute, relative } of files) {
    map[relative] = fs.readFileSync(absolute).toString('base64');
  }

  const template = fs.readFileSync(TEMPLATE, 'utf8').replace(/^'use strict';\s*/, '');

  const header = [
    '// Сгенерировано portable/build-portable.mjs — не редактируйте вручную.',
    `// Файлов платформы внутри: ${files.length}, версия ${version}.`,
    "'use strict';",
    `const __COSMOLAB_FILES__ = ${JSON.stringify(map)};`,
    `const __COSMOLAB_VERSION__ = ${JSON.stringify(version)};`,
    ''
  ].join('\n');

  fs.writeFileSync(BUNDLE, header + template, 'utf8');

  const bytes = Buffer.byteLength(fs.readFileSync(BUNDLE));
  log(`   файлов: ${files.length}, bundle.js: ${(bytes / 1024).toFixed(0)} КБ`);
  return files.length;
}

function writeSeaConfig() {
  const config = {
    main: path.relative(ROOT, BUNDLE).split(path.sep).join('/'),
    output: path.relative(ROOT, SEA_BLOB).split(path.sep).join('/'),
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false
  };
  fs.writeFileSync(SEA_CONFIG, JSON.stringify(config, null, 2) + '\n', 'utf8');
}

function buildBlob() {
  execFileSync(process.execPath, ['--experimental-sea-config', SEA_CONFIG], {
    cwd: ROOT,
    stdio: 'inherit'
  });
  const size = fs.statSync(SEA_BLOB).size;
  log(`   sea-prep.blob: ${(size / 1024).toFixed(0)} КБ`);
  return size;
}

function download(url, destination) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, (response) => {
      if (response.statusCode === 301 || response.statusCode === 302) {
        download(response.headers.location, destination).then(resolve, reject);
        return;
      }
      if (response.statusCode !== 200) {
        reject(new Error(`HTTP ${response.statusCode}: ${url}`));
        return;
      }
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        const data = Buffer.concat(chunks);
        fs.writeFileSync(destination, data);
        resolve(data.length);
      });
    });
    request.on('error', reject);
  });
}

async function ensureNodeBinary(target) {
  const version = process.version; // например v20.20.2
  fs.mkdirSync(CACHE_DIR, { recursive: true });

  if (target === 'win') {
    const cached = path.join(CACHE_DIR, `node-${version}-win-x64.exe`);
    if (fs.existsSync(cached)) {
      return cached;
    }
    const url = `https://nodejs.org/dist/${version}/win-x64/node.exe`;
    log(`   скачиваю ${url}`);
    const size = await download(url, cached);
    log(`   node.exe: ${(size / 1024 / 1024).toFixed(1)} МБ`);
    return cached;
  }

  // Linux: берём бинарник текущего Node.js.
  return process.execPath;
}

function inject(sourceBinary, outputPath, blobPath, version) {
  const postjectArgs = [
    '--yes',
    'postject',
    outputPath,
    'NODE_SEA_BLOB',
    blobPath,
    '--sentinel-fuse',
    SENTINEL_FUSE
  ];

  log('   внедряю SEA-блоб (postject)…');
  try {
    execFileSync('npx', postjectArgs, { cwd: ROOT, stdio: 'inherit' });
  } catch (error) {
    throw new Error(
      'postject завершился с ошибкой. Убедитесь, что есть доступ к npm-реестру:\n' +
      '  npm install --no-save postject\n' +
      `  npx postject ${path.relative(ROOT, outputPath)} NODE_SEA_BLOB ${path.relative(ROOT, blobPath)} ` +
      `--sentinel-fuse ${SENTINEL_FUSE}`
    );
  }

  const size = fs.statSync(outputPath).size;
  log(`   готово: ${path.relative(ROOT, outputPath)} (${(size / 1024 / 1024).toFixed(1)} МБ, Node ${version})`);
}

async function buildTarget(target, blobPath, version) {
  const isWin = target === 'win';
  const outputPath = path.join(RELEASE_DIR, isWin ? 'CosmoLab.exe' : 'CosmoLab-linux-x64');

  log(`\n▶ Цель: ${isWin ? 'Windows x64 (.exe)' : 'Linux x64'}`);
  const nodeBinary = await ensureNodeBinary(target);
  fs.copyFileSync(nodeBinary, outputPath);
  if (!isWin) {
    fs.chmodSync(outputPath, 0o755);
  }
  inject(outputPath, outputPath, blobPath, process.version);
  return outputPath;
}

async function main() {
  const argv = process.argv.slice(2);
  const targetArg = argv.includes('--target') ? argv[argv.indexOf('--target') + 1] : 'both';
  const targets = targetArg === 'both' ? ['win', 'linux'] : [targetArg];
  const version = readVersion();

  fs.mkdirSync(RELEASE_DIR, { recursive: true });

  log('1. Упаковка файлов платформы');
  buildBundle(version);

  log('2. Подготовка SEA-блоба');
  writeSeaConfig();
  buildBlob();

  log('3. Сборка исполняемых файлов');
  const built = [];
  for (const target of targets) {
    if (target !== 'win' && target !== 'linux') {
      throw new Error(`Неизвестная цель: ${target}`);
    }
    built.push(await buildTarget(target, SEA_BLOB, version));
  }

  log('\nИтог:');
  for (const file of built) {
    log(`  ${path.relative(ROOT, file)} — ${(fs.statSync(file).size / 1024 / 1024).toFixed(1)} МБ`);
  }
  log(`  Платформа: ${os.platform()} ${os.arch()}, Node ${process.version}`);
}

main().catch((error) => {
  console.error('\nОшибка сборки:', error.message);
  process.exit(1);
});
