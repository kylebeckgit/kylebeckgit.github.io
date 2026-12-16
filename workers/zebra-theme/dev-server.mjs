/**
 * Local API for Design your Zebra theme.
 * Downloads are unlocked for this computer. Payments are not live.
 *
 *   node dev-server.mjs
 *   npm run dev
 *   open http://127.0.0.1:4321/design-zebra-theme/
 */
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { memoryLedger } from './src/ledger.js';
import { handle } from './src/index.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const baseDir = path.join(root, 'base');
const quotaFile = path.join(root, '.quota-dev.json');
const port = Number(process.env.PORT || 8788);

async function walk(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'monthly') continue;
      files.push(...await walk(full));
    } else if (entry.isFile() && entry.name !== 'manifest.json') {
      files.push({
        path: path.relative(baseDir, full).split(path.sep).join('/'),
        data: new Uint8Array(await readFile(full)),
      });
    }
  }
  return files;
}

const basePromise = walk(baseDir);

async function fileLedger() {
  let raw = {};
  try { raw = JSON.parse(await readFile(quotaFile, 'utf8')); } catch { raw = {}; }
  const map = new Map(Object.entries(raw));
  const ledger = memoryLedger(map);
  const take = ledger.take.bind(ledger);
  ledger.take = async (input) => {
    const decision = await take(input);
    await writeFile(quotaFile, JSON.stringify(Object.fromEntries(map)));
    return decision;
  };
  return ledger;
}

const ledger = await fileLedger();
const cfg = {
  server: 'sandbox',
  memberProductIds: [
    '404f0f0a-b563-412a-b4d3-042bb7ef2c07',
    'f92799dc-4fef-4192-998a-21a00c175f36',
  ],
  token: process.env.POLAR_ACCESS_TOKEN || '',
  grantSecret: process.env.GRANT_SECRET || '',
  memberTokenSecret: process.env.MEMBER_TOKEN_SECRET || '',
  allowDev: true,
};

const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const host = req.headers.host || `127.0.0.1:${port}`;
  const request = new Request(`http://${host}${req.url}`, {
    method: req.method,
    headers: req.headers,
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
  });
  const response = await handle(request, {
    cfg,
    env: {
      LLM_API_KEY: process.env.LLM_API_KEY || '',
      LLM_API_URL: process.env.LLM_API_URL || '',
      LLM_MODEL: process.env.LLM_MODEL || '',
    },
    ledger,
    loadBase: () => basePromise,
    loadMonthly: async () => readFile(path.join(baseDir, 'monthly', 'Zebra3-Theme-Moss-Brass.zip')),
  });
  const headers = Object.fromEntries(response.headers.entries());
  res.writeHead(response.status, headers);
  res.end(Buffer.from(await response.arrayBuffer()));
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Zebra theme API on http://127.0.0.1:${port}`);
  console.log('Downloads are unlocked for this computer. Polar products are placeholders.');
});
