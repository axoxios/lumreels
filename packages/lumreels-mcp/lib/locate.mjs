// Tìm bản cài LumReels trên máy. Chỉ ĐỌC đĩa: không tải, không cài, không sửa gì.
// Thứ tự: LUMREELS_DIR → %LOCALAPPDATA%\LumReels\app (bộ cài Windows) → ~/.lumreels/app.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const INSTALL_URL = 'https://github.com/lumtekvn/lumreels#install';
export const MIN_NODE_MAJOR = 22;

/** Các thư mục ứng viên theo thứ tự ưu tiên: [{ dir, from }]. */
export function candidates(env = process.env) {
  const out = [];
  const custom = (env.LUMREELS_DIR || '').trim();
  // Bỏ qua giá trị rỗng hoặc chỗ giữ chưa thay (vd ${user_config.lumreels_dir} của MCPB khi người dùng để trống).
  if (custom && !custom.startsWith('${')) out.push({ dir: path.resolve(custom), from: 'LUMREELS_DIR' });
  if (env.LOCALAPPDATA) out.push({ dir: path.join(env.LOCALAPPDATA, 'LumReels', 'app'), from: 'Windows installer' });
  out.push({ dir: path.join(os.homedir(), '.lumreels', 'app'), from: '~/.lumreels/app' });
  return out;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/** Kiểm 1 thư mục: trả { ok, dir, from, version, problem }. problem = câu giải thích cho người dùng khi chưa dùng được. */
export function inspect(dir, from) {
  const server = path.join(dir, 'mcp', 'server.mjs');
  if (!fs.existsSync(server)) return { ok: false, dir, from, problem: `no LumReels app at ${dir} (mcp/server.mjs missing)` };
  const pkg = readJson(path.join(dir, 'package.json'));
  if (!pkg || pkg.name !== 'lumreels') return { ok: false, dir, from, problem: `${dir} has mcp/server.mjs but its package.json is not the LumReels app` };
  if (!fs.existsSync(path.join(dir, 'node_modules', '@modelcontextprotocol', 'sdk', 'package.json'))) {
    return { ok: false, dir, from, version: pkg.version, problem: `LumReels ${pkg.version} at ${dir} is not set up yet: run "npm install" in that folder` };
  }
  return { ok: true, dir, from, version: pkg.version, server };
}

/**
 * Bản cài dùng được đầu tiên. LUMREELS_DIR đã đặt mà sai thì KHÔNG rơi xuống chỗ khác (tránh chạy nhầm bản),
 * trả lỗi của chính nó. Không thấy gì: { ok:false, problems:[...] }.
 */
export function locate(env = process.env) {
  const problems = [];
  for (const { dir, from } of candidates(env)) {
    const r = inspect(dir, from);
    if (r.ok) return r;
    if (from === 'LUMREELS_DIR') return { ...r, problems: [r.problem] };
    // Thư mục không tồn tại thì không đáng kể ra; có mà hỏng thì báo.
    if (fs.existsSync(dir)) problems.push(r.problem);
  }
  return { ok: false, problems };
}

export function nodeTooOld(version = process.versions.node) {
  return Number(version.split('.')[0]) < MIN_NODE_MAJOR;
}
