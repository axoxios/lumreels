// Đồng bộ gói lumreels-mcp với app ở gốc repo, chạy mỗi lần ra bản app mới (trước npm publish / mcp-publisher publish):
//   node packages/lumreels-mcp/scripts/sync.mjs
// 1. version = version của app (package.json gốc) → package.json gói, mcpb/manifest.json, server.json.
// 2. tools.json = ảnh chụp tools/list của mcp/server.mjs thật (qua client MCP SDK) → server dự phòng và manifest MCPB.
// 3. dist/lumreels-mcp-<v>.mcpb (zip tất định) + SHA-256 → server.json (gói mcpb trỏ GitHub Release v<v>).
// Cần node_modules của app (npm install ở gốc). Không đụng .env, không mạng.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const PKG = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ROOT = path.resolve(PKG, '..', '..');
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const writeJson = (f, o) => fs.writeFileSync(f, JSON.stringify(o, null, 2) + '\n');

const NAME = 'io.github.lumtekvn/lumreels';
const REPO = 'https://github.com/lumtekvn/lumreels';
const DESCRIPTION = 'Turn text into vertical 9:16 MP4 reels: 100+ styles, voice, music, rendered on your own computer.';
const version = readJson(path.join(ROOT, 'package.json')).version;

// 1. version
const pkgFile = path.join(PKG, 'package.json');
const pkg = readJson(pkgFile);
pkg.version = version;
writeJson(pkgFile, pkg);
console.log(`version ${version}`);

// 2. ảnh chụp tools/list
const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'mcp', 'server.mjs')], cwd: ROOT, env: { ...process.env }, stderr: 'ignore' });
const client = new Client({ name: 'lumreels-mcp-sync', version });
await client.connect(transport);
const { tools } = await client.listTools();
await client.close();
const keep = ['name', 'title', 'description', 'inputSchema', 'outputSchema', 'annotations'];
const snap = tools.map((t) => Object.fromEntries(keep.filter((k) => t[k] !== undefined).map((k) => [k, t[k]])));
writeJson(path.join(PKG, 'tools.json'), { appVersion: version, tools: snap });
console.log(`tools.json: ${snap.length} tools`);

// 3. MCPB
const manifestFile = path.join(PKG, 'mcpb', 'manifest.json');
const manifest = readJson(manifestFile);
manifest.version = version;
// MCPB: mô tả tool ngắn (danh bạ chỉ hiện 1 dòng), lấy câu đầu.
manifest.tools = snap.map((t) => ({ name: t.name, description: (t.title ? t.title + ': ' : '') + t.description.split(/(?<=\.)\s/)[0].slice(0, 200) }));
writeJson(manifestFile, manifest);

const files = [['manifest.json', fs.readFileSync(manifestFile)]];
const addDir = (dir, prefix) => {
  for (const name of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) addDir(p, `${prefix}${name}/`);
    else files.push([prefix + name, fs.readFileSync(p)]);
  }
};
addDir(path.join(PKG, 'bin'), 'server/bin/');
addDir(path.join(PKG, 'lib'), 'server/lib/');
for (const f of ['package.json', 'tools.json', 'README.md', 'LICENSE']) files.push([`server/${f}`, fs.readFileSync(path.join(PKG, f))]);

const dist = path.join(PKG, 'dist');
fs.mkdirSync(dist, { recursive: true });
const bundleName = `lumreels-mcp-${version}.mcpb`;
const bundle = zip(files);
fs.writeFileSync(path.join(dist, bundleName), bundle);
const sha = crypto.createHash('sha256').update(bundle).digest('hex');
console.log(`dist/${bundleName}: ${bundle.length} bytes, sha256 ${sha}`);

// server.json
writeJson(path.join(PKG, 'server.json'), {
  $schema: 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json',
  name: NAME,
  title: 'LumReels',
  description: DESCRIPTION,
  websiteUrl: 'https://reels.lumtek.net',
  repository: { url: REPO, source: 'github', subfolder: 'packages/lumreels-mcp' },
  icons: [{ src: 'https://reels.lumtek.net/favicon.svg', mimeType: 'image/svg+xml', sizes: ['any'] }],
  version,
  packages: [
    {
      registryType: 'npm',
      registryBaseUrl: 'https://registry.npmjs.org',
      identifier: pkg.name,
      version,
      runtimeHint: 'npx',
      transport: { type: 'stdio' },
      environmentVariables: [{
        name: 'LUMREELS_DIR',
        description: 'Folder of your LumReels install (contains mcp/server.mjs). Optional: auto-detected otherwise.',
        isRequired: false,
        format: 'filepath',
      }],
    },
    {
      registryType: 'mcpb',
      identifier: `${REPO}/releases/download/v${version}/${bundleName}`,
      version,
      fileSha256: sha,
      transport: { type: 'stdio' },
    },
  ],
});
console.log('server.json written');

/** Zip tất định (giờ cố định 1980-01-01, thứ tự cố định, deflate) → cùng nội dung ra cùng SHA-256. */
function zip(entries) {
  const locals = []; const centrals = []; let offset = 0;
  for (const [name, data] of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const comp = zlib.deflateRawSync(data, { level: 9 });
    const crc = zlib.crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8);
    head.writeUInt16LE(0, 10); head.writeUInt16LE(0x21, 12); head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(comp.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(nameBuf.length, 26); head.writeUInt16LE(0, 28);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(0x031e, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(8, 10);
    cen.writeUInt16LE(0, 12); cen.writeUInt16LE(0x21, 14); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt16LE(0, 30); cen.writeUInt16LE(0, 32); cen.writeUInt16LE(0, 34); cen.writeUInt16LE(0, 36);
    cen.writeUInt32LE((0o100644 << 16) >>> 0, 38); cen.writeUInt32LE(offset, 42);
    locals.push(head, nameBuf, comp); centrals.push(cen, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cdir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdir, end]);
}
