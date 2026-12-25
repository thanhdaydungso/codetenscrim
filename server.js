'use strict';

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');
const blacklist = require('./blacklist');
const { importUids, parseCodeList } = require('./blacklist-import');

// Đọc .env nếu có (không cần thư viện ngoài)
for (const envName of ['.env.local', '.env']) {
  try {
    const envFile = path.join(__dirname, envName);
    fs.readFileSync(envFile, 'utf8').split(/\r?\n/).forEach(line => {
      const match = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
      if (match && !process.env[match[1]]) process.env[match[1]] = match[2];
    });
  } catch {}
}

const PORT = Number(process.env.PORT || 3000);
const ADMIN_KEY = String(process.env.ADMIN_KEY || 'change-me');
const ADMIN_KEY_2 = String(process.env.ADMIN_KEY_2 || '');
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const TEAM_FILE = path.join(DATA_DIR, 'submissions.json');
const CUSTOM_FILE = path.join(DATA_DIR, 'customs.json');
const BLACKLIST_FILE = path.join(DATA_DIR, 'blacklist.json');
const BLACKLIST_APPLY_JOURNAL = path.join(DATA_DIR, 'blacklist-apply.pending.json');
const CONFIG_FILE = path.join(ROOT, 'config.json');
const SESSION_TTL = 12 * 60 * 60 * 1000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

const sessions = new Map();
let writeQueue = Promise.resolve();
const backend = process.env.DATA_BACKEND || 'supabase';
if (!['supabase', 'json'].includes(backend)) throw new Error('DATA_BACKEND không hợp lệ.');
const storage = backend === 'supabase'
  ? new (require('./supabase-storage').SupabaseStorage)({ url: process.env.SUPABASE_URL, secret: process.env.SUPABASE_SECRET_KEY })
  : null;
const {LogoBoardStore,validateBoard,validateLogo} = require('./logo-board-store');
const logoBoards = new LogoBoardStore({storage,dataDir:DATA_DIR});
function readData(file, fallback) {
  return storage ? storage.read(file === TEAM_FILE ? 'teams' : 'customs') : readJson(file, fallback);
}
async function readBlacklist() {
  if (storage) return storage.read('blacklist');
  try {
    const bytes = await fsp.readFile(BLACKLIST_FILE);
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (blacklist.isBlacklist(value)) return value;
  } catch (error) {
    if (error.code === 'ENOENT') throw blacklist.problem(503, 'Thiếu tệp Blacklist.');
  }
  throw blacklist.problem(503, 'Không đọc được dữ liệu Blacklist.');
}
function readSeed(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}

function defaultConfig() {
  return {
    siteName: 'CỔNG QUẢN LÝ CODE TÊN',
    defaultRegion: 'HV',
    teamSlotCount: 9999,
    maxPlayersPerTeam: 6,
    defaultColor: '#FFFFFF'
  };
}

function initialCustoms() {
  const now = new Date().toISOString();
  return ['MP', 'XN', 'HV', 'YN'].map((id, index) => ({
    id,
    name: id,
    teamRegion: 'SCRIM ' + id,
    color: '#FFFFFF',
    locked: false,
    createdAt: now,
    updatedAt: now
  }));
}

async function ensureStorage() {
  if (storage) {
    // Existing cloud data always wins. Import JSON only when initializing an empty database.
    if (!await storage.rpc('scrim_read')) {
      await storage.initialize(readSeed(CUSTOM_FILE, initialCustoms()), readSeed(TEAM_FILE, []));
    }
  } else {
    await fsp.mkdir(DATA_DIR, { recursive: true });
    await fsp.mkdir(BACKUP_DIR, { recursive: true });
    await finishBlacklistApply();
    for (const [file, fallback] of [[TEAM_FILE, []], [CUSTOM_FILE, initialCustoms()]]) {
      try { await fsp.access(file); }
      catch { await writeJsonAtomic(file, fallback); }
    }
    // Keep a separate initialization marker so a missing file cannot reset an existing list.
    const marker = path.join(DATA_DIR, '.blacklist-initialized');
    if (!fs.existsSync(marker)) {
      if (!fs.existsSync(BLACKLIST_FILE)) {
        await writeJsonAtomic(BLACKLIST_FILE, { entries: {}, history: [] });
      }
      await fsp.writeFile(marker, '');
    }
  }
  const blacklistData = await readBlacklist();
  const cfg = config();
  const storedTeams = await readData(TEAM_FILE, []);
  const storedCustoms = await readData(CUSTOM_FILE, initialCustoms());
  let changed = false;
  // Only retire untouched placeholder teams created by the old YN synchronizer.
  const retainedTeams = storedTeams.filter(team => {
    if (team.customId !== 'YN' || team.playerNation !== 'BLACKLIST' ||
        team.players?.length !== 1 || !team.createdAt || team.updatedAt !== team.createdAt) return true;
    const player = team.players[0];
    const entry = blacklist.playerEntry(blacklistData, player);
    return !entry?.ynSynced || team.teamName !== ('BLACKLIST ' + blacklist.uidKey(player.playerId)).slice(0, 40);
  });
  if (retainedTeams.length !== storedTeams.length) changed = true;
  const migratedTeams = retainedTeams.map((team, index) => {
    const customId = normalizeCustomId(team.customId || team.region || cfg.defaultRegion || 'HV');
    const now = new Date().toISOString();
    const storedStatus = ['pending', 'approved', 'rejected'].includes(team.status) ? team.status : 'approved';
    const migrated = {
      ...team,
      id: team.id || crypto.randomUUID(),
      editToken: /^[a-f0-9]{48}$/.test(team.editToken || '') ? team.editToken : crypto.randomBytes(24).toString('hex'),
      teamName: cleanText(team.teamName, 40) || `TEAM ${index + 1}`,
      customId,
      teamSlot: Number.isInteger(Number(team.teamSlot)) ? Number(team.teamSlot) : index + 1,
      status: storedStatus === 'pending' ? 'approved' : storedStatus,
      players: (team.players || []).map(player => ({ ...player, playerId: String(player.playerId ?? '').trim(), playerName: cleanText(player.playerName, 50) })),
      createdAt: team.createdAt || now,
      updatedAt: team.updatedAt || team.createdAt || now
    };
    if (!team.customId || !team.editToken || !team.createdAt || !['approved', 'rejected'].includes(team.status) || typeof team.players?.[0]?.playerId === 'number') changed = true;
    return migrated;
  });
  const missingIds = [...new Set(migratedTeams.map(team => team.customId))].filter(id => id && !storedCustoms.some(custom => custom.id === id));
  const legacyColors = { MP: '#8B3FD1', XN: '#D1493F', HV: '#C62A67', YN: '#E08B2D' };
  const updatedCustoms = storedCustoms.map(custom => {
    if (custom.id === 'MP' && !custom.mpWhiteDefaultV2) {
      changed = true;
      custom = { ...custom, color: '#FFFFFF', mpWhiteDefaultV2: true, updatedAt: new Date().toISOString() };
    }
    if (!custom.scrimRegionMigrated) {
      changed = true;
      const oldDefault = !custom.teamRegion || custom.teamRegion === custom.id || custom.teamRegion === custom.name;
      custom = { ...custom, teamRegion: oldDefault ? cleanText('SCRIM ' + (custom.name || custom.id), 30) : custom.teamRegion, scrimRegionMigrated: true };
    }
    if (custom.whiteDefaultMigrated) return custom;
    changed = true;
    const color = String(custom.color || '').toUpperCase();
    const wasDefault = color === legacyColors[custom.id] || color === '#000000' || !color;
    return { ...custom, color: wasDefault ? '#FFFFFF' : custom.color, whiteDefaultMigrated: true };
  });
  const migratedCustoms = [...updatedCustoms, ...missingIds.map(id => {
    changed = true;
    const now = new Date().toISOString();
    return { id, name: id, teamRegion: 'SCRIM ' + id, color: cfg.defaultColor, locked: false, createdAt: now, updatedAt: now };
  })];
  if (changed) {
    await backupFiles('schema-migration', [TEAM_FILE, CUSTOM_FILE, BLACKLIST_FILE]);
    await writeJsonAtomic(TEAM_FILE, migratedTeams);
    await writeJsonAtomic(CUSTOM_FILE, migratedCustoms);
  }
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) {
    console.error(`Không đọc được ${path.basename(file)}:`, error.message);
    return fallback;
  }
}

async function writeJsonAtomic(file, value) {
  if (storage && (file === TEAM_FILE || file === CUSTOM_FILE)) return storage.write(file === TEAM_FILE ? 'teams' : 'customs', value);
  if (storage && file === BLACKLIST_FILE) return storage.write('blacklist', value);
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fsp.writeFile(temp, JSON.stringify(value, null, 2), 'utf8');
  await fsp.rename(temp, file);
}

function withWriteLock(action) {
  const run = async () => {
    if (storage) return storage.run(action);
    await finishBlacklistApply();
    return action();
  };
  const next = writeQueue.then(run, run);
  writeQueue = next.catch(() => {});
  return next;
}

async function backupFiles(label, files = [TEAM_FILE, CUSTOM_FILE]) {
  if (storage) return storage.backup(label);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  await fsp.mkdir(BACKUP_DIR, { recursive: true });
  for (const file of files) {
    try {
      await fsp.copyFile(file, path.join(BACKUP_DIR, `${stamp}-${label}-${path.basename(file)}`));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

async function finishBlacklistApply() {
  const pending = readSeed(BLACKLIST_APPLY_JOURNAL, undefined);
  if (pending === undefined) return;
  if (!Array.isArray(pending?.teams) || !blacklist.isBlacklist(pending.blacklist)) {
    throw blacklist.problem(503, 'Không đọc được bản ghi áp dụng Blacklist đang chờ.');
  }
  await writeJsonAtomic(BLACKLIST_FILE, pending.blacklist);
  await writeJsonAtomic(TEAM_FILE, pending.teams);
  await fsp.unlink(BLACKLIST_APPLY_JOURNAL);
}

function config() {
  return { ...defaultConfig(), ...readJson(CONFIG_FILE, {}) };
}

function apiSuccess(res, status, message, data = {}) {
  return json(res, status, { success: true, message, data });
}

function apiError(res, status, message, errors = []) {
  return json(res, status, { success: false, message, errors });
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(body);
}

function json(res, status, value, headers = {}) {
  return send(res, status, JSON.stringify(value), { 'Content-Type': MIME['.json'], ...headers });
}

function parseBody(req, maxBytes = 1_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        const error = new Error('Dữ liệu gửi lên quá lớn.');
        error.status = 413;
        reject(error);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        const error = new Error('JSON không hợp lệ.');
        error.status = 400;
        reject(error);
      }
    });
    req.on('error', reject);
  });
}

function cleanText(value, max = 100) {
  return String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, max);
}

function blacklistStatus(data, players) {
  const reasons = new Map();
  for (const player of players) {
    const entry = blacklist.playerEntry(data, player);
    if (entry) reasons.set(entry.uid, entry.reason);
  }
  return [...reasons].map(([uid, reason]) => ({ uid, reason }));
}

function playerNation(player, team) {
  return cleanText(player.playerNation || team.playerNation || team.teamName, 40);
}

function protectAdminTeamEdit(data, current, updated) {
  const before = new Map(current.players.map(player => [player.playerId, player]));
  const after = new Map(updated.players.map(player => [player.playerId, player]));
  for (const player of [...current.players, ...updated.players]) {
    const entry = blacklist.playerEntry(data, player);
    if (!entry) continue;
    const original = before.get(player.playerId);
    const next = after.get(player.playerId);
    if (!original || !next || updated.customId !== current.customId ||
        original.playerName !== next.playerName ||
        (original.playerNation || '') !== (next.playerNation || '') ||
        playerNation(original, current) !== playerNation(next, updated)) {
      throw renameLockedError(entry);
    }
  }
  // Keep the stored row intact when BTC edits another member of the team.
  updated.players = updated.players.map(player =>
    blacklist.playerEntry(data, player) ? before.get(player.playerId) : player);
}

function assertPlayersUnlocked(data, ...lists) {
  for (const players of lists) {
    if (!Array.isArray(players)) continue;
    for (const player of players) {
      const entry = blacklist.playerEntry(data, player);
      if (entry) throw renameLockedError(entry);
    }
  }
}

function renameLockedError(entry) {
  return Object.assign(blacklist.problem(423, blacklist.LOCK_TITLE), { code: 'RENAME_LOCKED', uid: entry.uid, reason: entry.reason });
}

function normalizeColor(value, fallback = '#FFFFFF') {
  const color = cleanText(value, 7);
  return /^#[0-9a-fA-F]{6}$/.test(color) ? color.toUpperCase() : fallback;
}

function normalizeCustomId(value) {
  return cleanText(value, 24)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/[^A-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20);
}

function publicCustom(custom, teams, cfg) {
  const active = teams.filter(team => team.customId === custom.id && team.status !== 'rejected');
  return {
    ...custom,
    teamCount: active.length,
    playerCount: active.reduce((sum, team) => sum + (team.players?.length || 0), 0),
    capacity: cfg.teamSlotCount,
    available: !custom.locked,
    status: custom.locked ? 'locked' : 'open'
  };
}

function validatePlayers(input, maxPlayers) {
  const errors = [];
  const players = Array.isArray(input) ? input : [];
  if (players.length < 1) errors.push('Phải có ít nhất 1 thành viên.');
  if (players.length > maxPlayers) errors.push(`Một đội tối đa ${maxPlayers} thành viên.`);
  const seen = new Set();
  const normalized = [];
  players.forEach((player, index) => {
    const playerName = cleanText(player?.playerName, 50);
    const playerId = String(player?.playerId ?? '').trim();
    const uid = blacklist.uidKey(player?.playerId);
    const playerNation = cleanText(player?.playerNation, 40);
    if (!playerName) errors.push(`Thành viên ${index + 1}: thiếu tên ingame.`);
    if (!uid) {
      errors.push(`Thành viên ${index + 1}: ID game phải gồm 1 đến 64 chữ số. Hãy gửi ID dài dưới dạng chuỗi.`);
      return;
    }
    if (seen.has(uid)) {
      errors.push(`Thành viên ${index + 1}: ID ${playerId} bị trùng trong đội.`);
      return;
    }
    seen.add(uid);
    if (playerName) {
      normalized.push({ playerId, playerName, ...(playerNation ? { playerNation } : {}) });
    }
  });
  return { errors, players: normalized };
}

function validateTeamInput(input, cfg) {
  const teamName = cleanText(input.teamName, 40);
  const customId = normalizeCustomId(input.customId);
  const contact = cleanText(input.contact, 100);
  const note = cleanText(input.note, 300);
  const colorInput = cleanText(input.color, 7);
  const color = /^#[0-9a-fA-F]{6}$/.test(colorInput) ? normalizeColor(colorInput, '#FFFFFF') : '';
  const playerResult = validatePlayers(input.players, cfg.maxPlayersPerTeam);
  const errors = [...playerResult.errors];
  if (teamName.length < 2) errors.push('Tên team phải có từ 2 đến 40 ký tự.');
  if (!customId) errors.push('Chưa chọn custom.');
  return {
    errors,
    value: { teamName, customId, contact, note, color, players: playerResult.players }
  };
}

function conflictsForTeam(value, teams, ignoreId = '') {
  const peers = teams.filter(team => team.id !== ignoreId && team.customId === value.customId && team.status !== 'rejected');
  const errors = [];
  if (peers.some(team => team.teamName.localeCompare(value.teamName, 'vi', { sensitivity: 'accent' }) === 0)) {
    errors.push(`Tên team “${value.teamName}” đã tồn tại trong custom.`);
  }
  const owners = new Map();
  peers.forEach(team => (team.players || []).forEach(player => owners.set(blacklist.uidKey(player.playerId) || player.playerId, team.teamName)));
  value.players.forEach(player => {
    const owner = owners.get(blacklist.uidKey(player.playerId) || player.playerId);
    if (owner) errors.push(`ID ${player.playerId} đã thuộc team ${owner} trong custom.`);
  });
  return errors;
}

function nextSlot(customId, teams, cfg, ignoreId = '') {
  const used = new Set(teams.filter(t => t.id !== ignoreId && t.customId === customId && t.status !== 'rejected').map(t => Number(t.teamSlot)));
  for (let slot = 1; slot <= cfg.teamSlotCount; slot += 1) if (!used.has(slot)) return slot;
  return null;
}

function parseCookies(req) {
  return Object.fromEntries(String(req.headers.cookie || '').split(';').map(part => {
    const index = part.indexOf('=');
    return index < 0 ? ['', ''] : [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1))];
  }).filter(([key]) => key));
}

function adminSession(req) {
  const token = parseCookies(req).btc_session;
  const session = token && sessions.get(token);
  if (!session || session.expiresAt < Date.now()) {
    if (token) sessions.delete(token);
    return null;
  }
  session.expiresAt = Date.now() + SESSION_TTL;
  return session;
}

function sessionCookie(req, token, maxAge = Math.floor(SESSION_TTL / 1000)) {
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `btc_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function exportPlayerId(uid) {
  return Number.isSafeInteger(Number(uid)) ? Number(uid) : uid;
}

function prepareExport(custom, teams, cfg, data) {
  const approved = teams
    .filter(team => team.customId === custom.id && team.status === 'approved')
    .sort((left, right) => Number(left.teamSlot) - Number(right.teamSlot));
  const recordsById = new Map();
  const ownersById = new Map();
  const validationErrors = [];
  let rawPlayerCount = 0;

  for (const team of approved) {
    const latestInTeam = new Map();
    (team.players || []).forEach((player, index) => {
      rawPlayerCount += 1;
      const storedId = String(player?.playerId ?? '').trim();
      const playerId = blacklist.uidKey(player?.playerId);
      if (!playerId) {
        validationErrors.push({ playerId: storedId, team: team.teamName, customId: custom.id, reason: 'PlayerID phải gồm 1 đến 64 chữ số và giữ nguyên giá trị.' });
        return;
      }
      const playerName = cleanText(player?.playerName, 50);
      if (!playerName && !data.entries[playerId]) {
        validationErrors.push({ playerId, team: team.teamName, customId: custom.id, reason: 'Tên ingame đang để trống.' });
        return;
      }
      const updatedAt = Date.parse(player.updatedAt || team.updatedAt || team.createdAt || 0) || 0;
      const candidate = { player, playerId, playerName, team, updatedAt, index };
      const previous = latestInTeam.get(playerId);
      if (!previous || updatedAt > previous.updatedAt || (updatedAt === previous.updatedAt && index > previous.index)) {
        latestInTeam.set(playerId, candidate);
      }
    });

    for (const candidate of latestInTeam.values()) {
      if (!data.entries[candidate.playerId]) {
        if (!ownersById.has(candidate.playerId)) ownersById.set(candidate.playerId, new Map());
        ownersById.get(candidate.playerId).set(team.id, {
          teamId: team.id,
          teamName: team.teamName,
          customId: custom.id
        });
      }
      const previous = recordsById.get(candidate.playerId);
      if (!previous || candidate.updatedAt >= previous.updatedAt) recordsById.set(candidate.playerId, candidate);
    }
  }

  const conflicts = [...ownersById.entries()]
    .filter(([, owners]) => owners.size > 1)
    .map(([playerId, owners]) => ({ playerId, teams: [...owners.values()] }));

  const exportRows = new Map();
  for (const [uid, { player, playerName, team }] of recordsById) {
    exportRows.set(uid, {
      PlayerID: exportPlayerId(uid),
      PlayerNameOverwrite: playerName,
      PlayerNation: playerNation(player, team),
      Color: normalizeColor(team.color, cfg.defaultColor || '#FFFFFF')
    });
  }
  // Map.set replaces an existing UID in place and appends Blacklist-only UIDs.
  const entries = Object.entries(data.entries);
  for (const [uid, entry] of entries) {
    exportRows.set(uid, {
      PlayerID: exportPlayerId(uid),
      PlayerNameOverwrite: entry.reason,
      PlayerNation: entry.reason,
      Color: exportRows.get(uid)?.Color || normalizeColor(cfg.defaultColor, '#FFFFFF')
    });
  }
  const PlayerNameList = [...exportRows.values()];
  let latestTime = Date.parse(custom.updatedAt) || 0;
  for (const team of approved) {
    latestTime = Math.max(latestTime, Date.parse(team.updatedAt || team.createdAt) || 0);
  }
  for (const [, entry] of entries) {
    latestTime = Math.max(latestTime, Date.parse(entry.updatedAt || entry.addedAt) || 0);
  }

  return {
    output: {
      PlayerNameList,
      TeamRegionList: Array.from({ length: 15 }, (_, index) => ({
        TeamID: index + 1,
        TeamRegion: cleanText(custom.teamRegion || ('SCRIM ' + (custom.name || custom.id)), 30),
        Color: normalizeColor(custom.color, cfg.defaultColor || '#FFFFFF')
      }))
    },
    conflicts,
    validationErrors,
    latestUpdatedAt: latestTime ? new Date(latestTime).toISOString() : null,
    totalTeams: approved.length,
    totalPlayers: PlayerNameList.length,
    rawPlayerCount,
    conflictCount: conflicts.length,
    ready: conflicts.length === 0 && validationErrors.length === 0
  };
}

function buildExport(custom, teams, cfg, data) {
  if (!blacklist.isBlacklist(data)) throw blacklist.problem(503, 'Không đọc được dữ liệu Blacklist.');
  return prepareExport(custom, teams, cfg, data).output;
}

function readExportSnapshot() {
  return withWriteLock(async () => {
    if (storage) {
      const { blacklist: data, customs: latestCustoms, teams: latestTeams } = await storage.snapshot();
      return { data, latestCustoms, latestTeams };
    }
    const data = await readBlacklist();
    try {
      const latestCustoms = readSeed(CUSTOM_FILE);
      const latestTeams = readSeed(TEAM_FILE);
      if (Array.isArray(latestCustoms) && Array.isArray(latestTeams)) {
        return { data, latestCustoms, latestTeams };
      }
    } catch {}
    throw blacklist.problem(503, 'Không đọc được dữ liệu Custom để xuất file.');
  });
}

function sendExportError(res, prepared) {
  if (prepared.validationErrors.length) {
    return json(res, 422, {
      success: false,
      message: 'Không thể xuất file vì dữ liệu player chưa hợp lệ.',
      errors: prepared.validationErrors
    });
  }
  if (prepared.conflicts.length) {
    return json(res, 409, {
      success: false,
      message: 'Không thể xuất file vì có PlayerID bị trùng.',
      conflicts: prepared.conflicts
    });
  }
  return false;
}

function downloadJson(res, data) {
  const output = JSON.stringify(data, (key, value) => (
    key === 'PlayerID' && typeof value === 'string' ? JSON.rawJSON(value) : value
  ), 2);
  return send(res, 200, output, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Disposition': "attachment; filename=\"PlayerNameOverwrite.json\"; filename*=UTF-8''PlayerNameOverwrite.json",
    'Cache-Control': 'no-store, no-cache, must-revalidate'
  });
}

function serveStatic(req, res, url) {
  let requested = url.pathname;
  if (requested === '/') requested = '/index.html';
  if (/^\/custom\/[^/]+\/?$/.test(requested)) requested = '/custom.html';
  if (requested === '/admin' || requested === '/admin/') requested = '/admin.html';
  if (requested === '/admin/blacklist' || requested === '/admin/blacklist/') requested = '/admin.html';
  const decoded = decodeURIComponent(requested);
  const filePath = path.resolve(PUBLIC_DIR, `.${decoded}`);
  if (!filePath.startsWith(`${PUBLIC_DIR}${path.sep}`)) return send(res, 403, 'Forbidden');
  fs.stat(filePath, (error, stat) => {
    if (error || !stat.isFile()) return send(res, 404, 'Không tìm thấy trang.');
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ['.html', '.css', '.js'].includes(ext) ? 'no-cache' : 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff'
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

async function handlePublicApi(req, res, url, cfg) {
  const shareMatch=url.pathname.match(/^\/api\/logo-share\/([a-f0-9]{64})$/);
  if(shareMatch){
    const raw=parseCookies(req).logo_sender||'';
    const parts=raw.split('.');
    const sign=value=>crypto.createHmac('sha256',ADMIN_KEY).update('logo-sender:'+value).digest('hex');
    const valid=parts.length===2 && /^[a-f0-9]{64}$/.test(parts[0]) && /^[a-f0-9]{64}$/.test(parts[1]) && crypto.timingSafeEqual(Buffer.from(parts[1],'hex'),Buffer.from(sign(parts[0]),'hex'));
    if(req.method==='GET'){
      const sender=valid?parts[0]:crypto.randomBytes(32).toString('hex');
      const secure=req.socket.encrypted||req.headers['x-forwarded-proto']==='https';
      res.setHeader('Set-Cookie','logo_sender='+sender+'.'+sign(sender)+'; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400'+(secure?'; Secure':''));
      const visitor=crypto.createHash('sha256').update(sender).digest('hex');
      return apiSuccess(res,200,'Đã tải bảng nhận logo.',await logoBoards.call('public',{token:shareMatch[1],payload:{visitor}}));
    }
    if(req.method==='POST'){
      if(!valid)return apiError(res,428,'Hãy mở link nhận logo và cho phép cookie trước khi gửi.');
      const body=await parseBody(req,15_000_000);
      if(!Number.isInteger(body.slot)||body.slot<0||body.slot>=200)return apiError(res,400,'Đội không hợp lệ.');
      const logo=validateLogo({image:body.image,name:'Logo đội'});
      const visitor=crypto.createHash('sha256').update(parts[0]).digest('hex');
      return apiSuccess(res,201,'Đã nhận logo. Bạn chỉ được gửi một lần cho bản lưu này.',await logoBoards.call('submit',{token:shareMatch[1],payload:{slot:body.slot,logo,visitor}}));
    }
    return apiError(res,405,'Thao tác không được hỗ trợ.');
  }

  const teams = await readData(TEAM_FILE, []);
  const customs = await readData(CUSTOM_FILE, initialCustoms());

  if (req.method === 'GET' && url.pathname === '/api/config') {
    return apiSuccess(res, 200, 'Đã tải cấu hình.', {
      siteName: cfg.siteName,
      teamSlotCount: cfg.teamSlotCount,
      maxPlayersPerTeam: cfg.maxPlayersPerTeam,
      defaultColor: cfg.defaultColor
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/customs') {
    return apiSuccess(res, 200, 'Đã tải danh sách custom.', customs.map(item => publicCustom(item, teams, cfg)));
  }

  const customMatch = url.pathname.match(/^\/api\/customs\/([^/]+)$/);
  if (req.method === 'GET' && customMatch) {
    const id = normalizeCustomId(decodeURIComponent(customMatch[1]));
    const custom = customs.find(item => item.id === id);
    if (!custom) return apiError(res, 404, 'Không tìm thấy custom.');
    return apiSuccess(res, 200, 'Đã tải custom.', publicCustom(custom, teams, cfg));
  }

  if (req.method === 'POST' && url.pathname === '/api/submissions') {
    const body = await parseBody(req);
    return withWriteLock(async () => {
      const latestTeams = await readData(TEAM_FILE, []);
      const latestCustoms = await readData(CUSTOM_FILE, initialCustoms());
      const checked = validateTeamInput(body, cfg);
      assertPlayersUnlocked(await readBlacklist(), body.players);
      if (checked.errors.length) return apiError(res, 400, 'Thông tin đội chưa hợp lệ.', checked.errors);
      const custom = latestCustoms.find(item => item.id === checked.value.customId);
      if (!custom) return apiError(res, 404, 'Custom không tồn tại.');
      if (custom.locked) return apiError(res, 409, 'Custom đã bị BTC khóa.');
      const slot = nextSlot(custom.id, latestTeams, cfg);
      const conflicts = conflictsForTeam(checked.value, latestTeams);
      if (conflicts.length) return apiError(res, 409, 'Tên team hoặc ID game đã tồn tại.', conflicts);
      const now = new Date().toISOString();
      const team = {
        id: crypto.randomUUID(),
        editToken: crypto.randomBytes(24).toString('hex'),
        ...checked.value,
        teamSlot: slot,
        status: 'approved',
        createdAt: now,
        updatedAt: now
      };
      latestTeams.push(team);
      await writeJsonAtomic(TEAM_FILE, latestTeams);
      return apiSuccess(res, 201, 'Đã lưu code tên thành công.', {
        submissionId: team.id,
        editToken: team.editToken,
        team: { ...team, editToken: undefined }
      });
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/submissions/rename-status') {
    const body = await parseBody(req);
    if (!Array.isArray(body?.players) || body.players.length > cfg.maxPlayersPerTeam) {
      return apiError(res, 400, 'Danh sách thành viên không hợp lệ.');
    }
    const current = body.editToken && teams.find(team => team.editToken === body.editToken);
    const data = await readBlacklist();
    const teamLocked = Boolean(current?.players.some(player => blacklist.playerEntry(data, player)));
    const blocked = blacklistStatus(data, [...(current?.players || []), ...body.players]);
    return apiSuccess(res, 200, 'Đã kiểm tra trạng thái đổi code tên.', {
      renameLocked: blocked.length > 0, teamLocked, blacklist: blocked
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/submissions/lookup') {
    const body = await parseBody(req);
    const customId = normalizeCustomId(body.customId);
    const uid = blacklist.uidKey(body.playerId);
    if (!uid) return apiError(res, 400, 'ID game không hợp lệ.');
    const data = await readBlacklist();
    const custom = customs.find(item => item.id === customId);
    const listed = custom && data.entries[uid];
    const matchingTeams = teams.filter(item => item.customId === customId && item.players.some(player => blacklist.uidKey(player.playerId) === uid));
    const approved = matchingTeams.find(item => item.status === 'approved');
    if (!approved && listed) {
      const player = { playerId: listed.uid, playerName: listed.reason };
      return apiSuccess(res, 200, 'Đã tìm thấy UID trong Blacklist.', {
        team: { teamName: 'BLACKLIST', players: [player] }, renameLocked: true, blacklistOnly: true,
        blacklist: blacklistStatus(data, [player])
      });
    }
    const team = approved || matchingTeams[0];
    if (!team) return apiError(res, 404, 'Không tìm thấy đội có ID này trong custom đang chọn.');
    const blocked = blacklistStatus(data, team.players);
    const renameLocked = blocked.length > 0;
    if (!renameLocked && (!custom || custom.locked)) return apiError(res, 409, 'Custom đã bị BTC khóa.');
    return apiSuccess(res, 200, 'Đã tìm thấy đội.', { editToken: team.editToken, team: { ...team, editToken: undefined }, renameLocked, blacklist: blocked });
  }

  const editMatch = url.pathname.match(/^\/api\/submissions\/([a-f0-9]{48})$/);
  if (editMatch && req.method === 'GET') {
    const team = teams.find(item => item.editToken === editMatch[1]);
    if (!team) return apiError(res, 404, 'Mã chỉnh sửa không hợp lệ.');
    const custom = customs.find(item => item.id === team.customId);
    const blocked = blacklistStatus(await readBlacklist(), team.players);
    return apiSuccess(res, 200, 'Đã tải thông tin đội.', { team, renameLocked: blocked.length > 0, blacklist: blocked, custom: custom && publicCustom(custom, teams, cfg) });
  }

  if (editMatch && req.method === 'PUT') {
    const body = await parseBody(req);
    return withWriteLock(async () => {
      const latestTeams = await readData(TEAM_FILE, []);
      const latestCustoms = await readData(CUSTOM_FILE, initialCustoms());
      const index = latestTeams.findIndex(item => item.editToken === editMatch[1]);
      if (index < 0) return apiError(res, 404, 'Mã chỉnh sửa không hợp lệ.');
      const current = latestTeams[index];
      const custom = latestCustoms.find(item => item.id === current.customId);
      const checked = validateTeamInput({ ...body, customId: current.customId }, cfg);
      assertPlayersUnlocked(await readBlacklist(), current.players, body.players);
      if (!custom || custom.locked) return apiError(res, 409, 'Custom đã bị BTC khóa, không thể cập nhật.');
      if (checked.errors.length) return apiError(res, 400, 'Thông tin đội chưa hợp lệ.', checked.errors);
      checked.value.color = current.color || checked.value.color;
      const conflicts = conflictsForTeam(checked.value, latestTeams, current.id);
      if (conflicts.length) return apiError(res, 409, 'Tên team hoặc ID game đã tồn tại.', conflicts);
      let teamSlot = current.teamSlot;
      if (current.status === 'rejected') {
        teamSlot = nextSlot(current.customId, latestTeams, cfg, current.id) || current.teamSlot;
      }
      latestTeams[index] = { ...current, ...checked.value, customId: current.customId, teamSlot, status: 'approved', updatedAt: new Date().toISOString() };
      await writeJsonAtomic(TEAM_FILE, latestTeams);
      return apiSuccess(res, 200, 'Cập nhật thông tin thành công.', { team: latestTeams[index] });
    });
  }

  return false;
}

async function handleBlacklistApi(req, res, pathname, admin) {
  const root = '/api/admin/blacklist';
  const match = pathname.match(/^\/api\/admin\/blacklist\/(\d{1,64})(?:\/(lock|unlock))?$/);
  if (pathname === root && req.method === 'GET') {
    const data = await readBlacklist();
    return apiSuccess(res, 200, 'Đã tải Blacklist.', blacklist.listBlacklist(data));
  }

  if (req.method === 'POST' && pathname === root + '/quick-apply') {
    const body = await parseBody(req, 2_000_000);
    const entries = parseCodeList(body?.text);
    return withWriteLock(async () => {
      const data = await readBlacklist();
      const now = new Date().toISOString();
      const lockCount = blacklist.lockCodeList(data, entries, admin.actor, now);
      if (lockCount) {
        await backupFiles('blacklist-quick-apply', [BLACKLIST_FILE]);
        await writeJsonAtomic(BLACKLIST_FILE, data);
      }
      const duplicates = entries.size - lockCount;
      return apiSuccess(res, 200, `Đã khóa ${lockCount} UID. Bỏ qua ${duplicates} UID đã có trong Blacklist.`,
        { uidCount: entries.size, lockCount, duplicates });
    });
  }

  if (req.method === 'POST' && (pathname === root || pathname === root + '/import')) {
    const single = pathname === root;
    const body = await parseBody(req, 3_200_000);
    const fields = blacklist.entryFields(body);
    const uids = single ? [blacklist.requireUid(body?.uid)] : importUids(body);
    return withWriteLock(async () => {
      const data = await readBlacklist();
      const now = new Date().toISOString();
      const added = [];
      let duplicates = 0;
      for (const uid of uids) {
        const key = blacklist.uidKey(uid);
        if (data.entries[key]) {
          duplicates += 1;
          continue;
        }
        const entry = blacklist.makeEntry(uid, fields, now);
        data.entries[key] = entry;
        added.push(entry);
      }
      if (single && duplicates) return apiError(res, 409, 'UID đã có trong Blacklist.');
      if (added.length) await writeJsonAtomic(BLACKLIST_FILE, data);
      if (single) return apiSuccess(res, 201, 'Đã thêm UID vào Blacklist.', added[0]);
      return apiSuccess(res, added.length ? 201 : 200,
        'Đã nhập ' + added.length + ' UID. Bỏ qua ' + duplicates + ' UID trùng.', { added: added.length, duplicates });
    });
  }

  if (!match) return false;
  const [, uid, action] = match;
  const edit = !action && req.method === 'PUT';
  const remove = !action && req.method === 'DELETE';
  const setLock = action && req.method === 'POST';
  if (!edit && !remove && !setLock) return apiError(res, 405, 'Thao tác Blacklist không được hỗ trợ.');
  const body = edit || action === 'lock' ? await parseBody(req) : {};
  return withWriteLock(async () => {
    const data = await readBlacklist();
    const key = blacklist.uidKey(uid);
    const entry = data.entries[key];
    if (!entry) return apiError(res, 404, 'Không tìm thấy UID trong Blacklist.');
    const now = new Date().toISOString();
    const locked = blacklist.effectiveStatus(entry, Date.parse(now)) === 'locked';
    let message;
    if (edit) {
      if (body?.uid !== undefined && body.uid !== entry.uid) return apiError(res, 400, 'UID của bản ghi không thể thay đổi.');
      const fields = blacklist.entryFields({ ...entry, ...body });
      data.entries[key] = { ...entry, ...fields, updatedAt: now };
      message = 'Đã lưu thông tin vi phạm.';
    } else if (remove) {
      if (locked) blacklist.logLock(data, entry, 'unlocked', admin.actor, now, 'delete');
      delete data.entries[key];
      message = 'Đã xóa UID khỏi Blacklist.';
    } else if (action === 'lock') {
      const updated = blacklist.applyLock(entry, body?.expiresAt, now);
      if (locked && updated.expiresAt === entry.expiresAt) return apiSuccess(res, 200, 'UID đã được khóa.', entry);
      data.entries[key] = updated;
      blacklist.logLock(data, updated, 'locked', admin.actor, now);
      message = 'Đã xác minh và khóa đổi code tên.';
    } else {
      if (entry.status !== 'verified') return apiSuccess(res, 200, 'UID hiện chưa xác minh.', entry);
      data.entries[key] = { ...entry, status: 'unlocked', expiresAt: null, updatedAt: now };
      blacklist.logLock(data, entry, 'unlocked', admin.actor, now);
      message = 'Đã gỡ khóa xác minh. UID vẫn bị khóa đổi Code Tên khi còn trong Blacklist.';
    }
    await writeJsonAtomic(BLACKLIST_FILE, data);
    return apiSuccess(res, 200, message, remove ? undefined : data.entries[key]);
  });
}

async function handleAdminApi(req, res, url, cfg) {
  if (req.method === 'POST' && url.pathname === '/api/admin/login') {
    const body = await parseBody(req);
    const keyIndex = [ADMIN_KEY, ADMIN_KEY_2].findIndex(key => key && safeEqual(body.key || body.password, key));
    if (keyIndex < 0) {
      return apiError(res, 401, 'Mật khẩu quản trị không đúng.');
    }
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, { actor: keyIndex ? 'Admin 2' : 'Admin', createdAt: Date.now(), expiresAt: Date.now() + SESSION_TTL });
    return json(res, 200, { success: true, message: 'Đăng nhập BTC thành công.', data: {} }, { 'Set-Cookie': sessionCookie(req, token) });
  }

  if (req.method === 'POST' && url.pathname === '/api/admin/logout') {
    const token = parseCookies(req).btc_session;
    if (token) sessions.delete(token);
    return json(res, 200, { success: true, message: 'Đã đăng xuất.', data: {} }, { 'Set-Cookie': sessionCookie(req, '', 0) });
  }

  if (req.method === 'GET' && url.pathname === '/api/admin/session') {
    return adminSession(req)
      ? apiSuccess(res, 200, 'Phiên đăng nhập còn hiệu lực.', { authenticated: true })
      : apiError(res, 401, 'Bạn chưa đăng nhập.');
  }

  const admin = adminSession(req);
  if (!admin) return apiError(res, 401, 'Phiên đăng nhập đã hết hạn.');
  if (/^\/api\/admin\/blacklist(?:\/|$)/.test(url.pathname)) return handleBlacklistApi(req, res, url.pathname, admin);
  if (url.pathname === '/api/admin/logo-boards') {
    if(req.method==='GET')return apiSuccess(res,200,'Đã tải bản lưu logo.',await logoBoards.call('list'));
    if(req.method==='POST'){
      const body=await parseBody(req,101_000_000);
      const data=validateBoard(body.data);
      const name=cleanText(body.name,100);
      if(!name)return apiError(res,400,'Hãy nhập tên bản lưu.');
      const requestId=body.requestId;
      if(requestId && !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(requestId))return apiError(res,400,'Mã lưu không hợp lệ.');
      const saved=await logoBoards.call('create',{payload:{name,data,requestId}});
      return apiSuccess(res,201,'Đã lưu backup logo.',{id:saved.id,name:saved.name,token:saved.token,accepting:saved.accepting,expires_at:saved.expires_at,updated_at:saved.updated_at,teamCount:saved.teamCount??data.teams.length,missing:saved.missing??data.assignments.filter(i=>i===-1).length});
    }
  }
  const boardMatch=url.pathname.match(/^\/api\/admin\/logo-boards\/([a-f0-9-]{36})$/);
  if(boardMatch){
    if(req.method==='GET')return apiSuccess(res,200,'Đã mở backup logo.',await logoBoards.call('read',{id:boardMatch[1]}));
    if(req.method==='PATCH'){
      return apiError(res,405,'Link tự mở khi thiếu logo và tự khóa khi đủ logo.');
    }
  }


  if (req.method === 'GET' && url.pathname === '/api/admin/customs') {
    const teams = await readData(TEAM_FILE, []);
    const customs = await readData(CUSTOM_FILE, initialCustoms());
    return apiSuccess(res, 200, 'Đã tải dữ liệu quản trị.', customs.map(item => publicCustom(item, teams, cfg)));
  }

  if (req.method === 'POST' && url.pathname === '/api/admin/customs') {
    const body = await parseBody(req);
    return withWriteLock(async () => {
      const latest = await readData(CUSTOM_FILE, initialCustoms());
      const name = cleanText(body.name || body.teamRegion, 30);
      const id = normalizeCustomId(body.id || name);
      if (name.length < 2 || !id) return apiError(res, 400, 'Tên custom phải có ít nhất 2 ký tự.');
      if (latest.some(item => item.id === id || item.name.toLocaleLowerCase('vi') === name.toLocaleLowerCase('vi'))) {
        return apiError(res, 409, 'Tên custom đã tồn tại.');
      }
      const now = new Date().toISOString();
      const custom = {
        id,
        name,
        teamRegion: cleanText(body.teamRegion || ('SCRIM ' + name), 30),
        color: normalizeColor(body.color, cfg.defaultColor),
        locked: Boolean(body.locked),
        createdAt: now,
        updatedAt: now
      };
      latest.push(custom);
      await writeJsonAtomic(CUSTOM_FILE, latest);
      return apiSuccess(res, 201, 'Đã thêm custom.', custom);
    });
  }

  const customMatch = url.pathname.match(/^\/api\/admin\/customs\/([^/]+)$/);
  if (customMatch && req.method === 'PUT') {
    const id = normalizeCustomId(decodeURIComponent(customMatch[1]));
    const body = await parseBody(req);
    return withWriteLock(async () => {
      const latest = await readData(CUSTOM_FILE, initialCustoms());
      const index = latest.findIndex(item => item.id === id);
      if (index < 0) return apiError(res, 404, 'Không tìm thấy custom.');
      latest[index] = {
        ...latest[index],
        name: cleanText(body.name ?? latest[index].name, 30) || latest[index].name,
        teamRegion: cleanText(body.teamRegion ?? latest[index].teamRegion, 30) || latest[index].teamRegion,
        color: normalizeColor(body.color, latest[index].color),
        locked: body.locked === undefined ? latest[index].locked : Boolean(body.locked),
        updatedAt: new Date().toISOString()
      };
      await writeJsonAtomic(CUSTOM_FILE, latest);
      return apiSuccess(res, 200, 'Đã lưu custom.', latest[index]);
    });
  }

  if (customMatch && req.method === 'DELETE') {
    const id = normalizeCustomId(decodeURIComponent(customMatch[1]));
    const customs = await readData(CUSTOM_FILE, initialCustoms());
    if (!customs.some(item => item.id === id)) return apiError(res, 404, 'Kh?ng t?m th?y custom.');
    return apiError(res, 403, 'Custom được lưu cố định, không được xóa. Có thể khóa nhận.');
  }

  const customTeamsMatch = url.pathname.match(/^\/api\/admin\/customs\/([^/]+)\/teams$/);
  if (customTeamsMatch && req.method === 'GET') {
    const id = normalizeCustomId(decodeURIComponent(customTeamsMatch[1]));
    const customs = await readData(CUSTOM_FILE, initialCustoms());
    if (!customs.some(item => item.id === id)) return apiError(res, 404, 'Không tìm thấy custom.');
    const teams = await readData(TEAM_FILE, []);
    const data = await readBlacklist();
    const editableTeams = teams.filter(team => team.customId === id).map(team => ({
      ...team,
      players: team.players.map(player => {
        const entry = blacklist.playerEntry(data, player);
        return entry ? { ...player, blacklistLocked: true, blacklistReason: entry.reason } : player;
      })
    }));
    return apiSuccess(res, 200, 'Đã tải danh sách team.', editableTeams);
  }

  const teamMatch = url.pathname.match(/^\/api\/admin\/teams\/([^/]+)$/);
  if (teamMatch && req.method === 'PUT') {
    const body = await parseBody(req);
    const id = decodeURIComponent(teamMatch[1]);
    return withWriteLock(async () => {
      const latestTeams = await readData(TEAM_FILE, []);
      const latestCustoms = await readData(CUSTOM_FILE, initialCustoms());
      const index = latestTeams.findIndex(team => team.id === id);
      if (index < 0) return apiError(res, 404, 'Không tìm thấy team.');
      const current = latestTeams[index];
      const targetId = normalizeCustomId(body.customId || current.customId);
      const target = latestCustoms.find(item => item.id === targetId);
      if (!target) return apiError(res, 404, 'Custom đích không tồn tại.');
      const checked = validateTeamInput({ ...current, ...body, customId: targetId }, cfg);
      const updated = { ...current, ...checked.value };
      if (body.playerNation != null) updated.playerNation = cleanText(body.playerNation, 40);
      protectAdminTeamEdit(await readBlacklist(), current, updated);
      if (checked.errors.length) return apiError(res, 400, 'Thông tin team chưa hợp lệ.', checked.errors);
      const conflicts = conflictsForTeam(updated, latestTeams, id);
      if (conflicts.length) return apiError(res, 409, 'Dữ liệu trùng trong custom.', conflicts);
      let slot = current.teamSlot;
      if (targetId !== current.customId) {
        slot = nextSlot(targetId, latestTeams, cfg, id);
        if (!slot) return apiError(res, 409, 'Custom đích đã đầy.');
      }
      latestTeams[index] = {
        ...updated,
        teamSlot: slot,
        status: 'approved',
        updatedAt: new Date().toISOString()
      };
      await writeJsonAtomic(TEAM_FILE, latestTeams);
      return apiSuccess(res, 200, 'Đã cập nhật team.', latestTeams[index]);
    });
  }

  if (teamMatch && req.method === 'DELETE') {
    const id = decodeURIComponent(teamMatch[1]);
    return withWriteLock(async () => {
      const latest = await readData(TEAM_FILE, []);
      const current = latest.find(team => team.id === id);
      if (!current) return apiError(res, 404, 'Không tìm thấy team.');
      assertPlayersUnlocked(await readBlacklist(), current.players);
      await backupFiles(`delete-team-${id}`);
      await writeJsonAtomic(TEAM_FILE, latest.filter(team => team.id !== id));
      return apiSuccess(res, 200, 'Đã xóa team và tạo bản sao lưu.');
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/admin/import') {
    const body = await parseBody(req, 2_000_000);
    const targetId = normalizeCustomId(body.customId);
    const inputs = Array.isArray(body.teams) ? body.teams : [];
    if (!inputs.length) return apiError(res, 400, 'Chưa có team để nạp.');
    return withWriteLock(async () => {
      const latestTeams = await readData(TEAM_FILE, []);
      const latestCustoms = await readData(CUSTOM_FILE, initialCustoms());
      const custom = latestCustoms.find(item => item.id === targetId);
      if (!custom) return apiError(res, 404, 'Custom không tồn tại.');
      const staged = [];
      const errors = [];
      const data = await readBlacklist();
      for (let index = 0; index < inputs.length; index += 1) {
        const checked = validateTeamInput({ ...inputs[index], customId: targetId }, cfg);
        assertPlayersUnlocked(data, inputs[index]?.players);
        const conflicts = checked.errors.length ? [] : conflictsForTeam(checked.value, [...latestTeams, ...staged]);
        if (checked.errors.length || conflicts.length) {
          errors.push(`Team ${index + 1}: ${[...checked.errors, ...conflicts].join(' ')}`);
          continue;
        }
        const slot = nextSlot(targetId, [...latestTeams, ...staged], cfg);
        if (!slot) { errors.push(`Team ${index + 1}: custom đã đầy.`); continue; }
        const now = new Date().toISOString();
        staged.push({
          id: crypto.randomUUID(), editToken: crypto.randomBytes(24).toString('hex'), ...checked.value,
          teamSlot: slot, status: 'approved', createdAt: now, updatedAt: now
        });
      }
      if (errors.length) return apiError(res, 400, 'Danh sách còn lỗi, chưa lưu dữ liệu.', errors);
      await writeJsonAtomic(TEAM_FILE, [...latestTeams, ...staged]);
      return apiSuccess(res, 201, `Đã nạp ${staged.length} team.`, { count: staged.length });
    });
  }

  const exportMatch = url.pathname.match(/^\/api\/admin\/export\/([^/]+)$/);
  if (req.method === 'GET' && exportMatch) {
    const { data, latestCustoms, latestTeams } = await readExportSnapshot();
    const id = normalizeCustomId(decodeURIComponent(exportMatch[1]));
    const custom = latestCustoms.find(item => item.id === id);
    if (!custom) return apiError(res, 404, 'Không tìm thấy custom.');
    const prepared = prepareExport(custom, latestTeams, cfg, data);
    const failed = sendExportError(res, prepared);
    if (failed !== false) return failed;
    return downloadJson(res, prepared.output);
  }

  const previewMatch = url.pathname.match(/^\/api\/admin\/export-preview\/([^/]+)$/);
  if (req.method === 'GET' && previewMatch) {
    const { data, latestCustoms, latestTeams } = await readExportSnapshot();
    const id = normalizeCustomId(decodeURIComponent(previewMatch[1]));
    const custom = latestCustoms.find(item => item.id === id);
    if (!custom) return apiError(res, 404, 'Không tìm thấy custom.');
    const prepared = prepareExport(custom, latestTeams, cfg, data);
    return apiSuccess(res, 200, 'Dữ liệu export đã được đồng bộ từ storage.', {
      synchronized: true,
      ready: prepared.ready,
      latestUpdatedAt: prepared.latestUpdatedAt,
      totalTeams: prepared.totalTeams,
      totalPlayers: prepared.totalPlayers,
      rawPlayerCount: prepared.rawPlayerCount,
      conflictCount: prepared.conflictCount,
      conflicts: prepared.conflicts,
      errors: prepared.validationErrors,
      blacklistUids: Object.keys(data.entries),
      players: prepared.output.PlayerNameList
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/admin/export-all') {
    const { data, latestCustoms, latestTeams } = await readExportSnapshot();
    const approved = latestTeams.filter(team => team.status === 'approved');
    const activeCustomIds = [...new Set(approved.map(team => team.customId))];
    const preparedByCustom = new Map();
    for (const customId of activeCustomIds) {
      const custom = latestCustoms.find(item => item.id === customId);
      if (!custom) return apiError(res, 404, `Custom ${customId} của team đã lưu không còn tồn tại.`);
      const prepared = prepareExport(custom, latestTeams, cfg, data);
      preparedByCustom.set(customId, prepared);
      const failed = sendExportError(res, prepared);
      if (failed !== false) return failed;
    }
    const ownersById = new Map();
    approved.forEach(team => (team.players || []).forEach(player => {
      const storedId = String(player?.playerId ?? '').trim();
      const playerId = blacklist.uidKey(storedId) || storedId;
      if (data.entries[playerId]) return;
      if (!ownersById.has(playerId)) ownersById.set(playerId, new Map());
      ownersById.get(playerId).set(team.id, { teamId: team.id, teamName: team.teamName, customId: team.customId });
    }));
    const conflicts = [...ownersById.entries()]
      .filter(([, owners]) => owners.size > 1)
      .map(([playerId, owners]) => ({ playerId, teams: [...owners.values()] }));
    if (conflicts.length) {
      return json(res, 409, { success: false, message: 'Không thể xuất file vì có PlayerID bị trùng giữa các custom.', conflicts });
    }
    if (activeCustomIds.length !== 1) {
      return json(res, 409, {
        success: false,
        message: activeCustomIds.length
          ? 'Không thể gộp nhiều custom vào một TeamRegionList 15 slot. Hãy chọn một custom để xuất.'
          : 'Chưa có team đã lưu để xuất. Hãy chọn một custom để kiểm tra.',
        customs: activeCustomIds
      });
    }
    const custom = latestCustoms.find(item => item.id === activeCustomIds[0]);
    if (!custom) return apiError(res, 404, 'Custom của team đã lưu không còn tồn tại.');
    const prepared = preparedByCustom.get(custom.id);
    return downloadJson(res, prepared.output);
  }

  if (req.method === 'DELETE' && /^\/api\/admin\/customs\/[^/]+\/teams$/.test(url.pathname)) {
    return apiError(res, 405, 'Đã tắt RS dữ liệu. Hãy chỉnh sửa hoặc xóa từng team khi cần.');
  }

  return false;
}

function serveLogo(req, res, url) {
  if (!adminSession(req)) {
    return send(res, 302, '', { Location: '/admin' });
  }
  if (url.pathname === '/logo' || url.pathname === '/admin/logo') {
    return send(res, 302, '', { Location: '/logo/' });
  }
  const files = {
    '/logo/': 'index.html',
    '/logo/index.html': 'index.html',
    '/logo/style.css': 'style.css',
    '/logo/script.js': 'script.js',
    '/logo/custom-picker.js': 'custom-picker.js',
    '/logo/logo-bundle.js': 'logo-bundle.js',
    '/logo/backup.js': 'backup.js',
    '/logo/avatars_b64.js': 'avatars_b64.js',
    ...Object.fromEntries(["Andrew","Kelly","Olivia","Ford","Nikita","Misha","Maxim","Kla","Paloma","Miguel","Caroline","Antonio","NgoKhong","Moco","Hayato"].map(name => ['/logo/avatars/' + name + '.png', 'avatars/' + name + '.png']))
  };
  const file = files[url.pathname];
  if (!file) return send(res, 404, 'Kh?ng t?m th?y trang.');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(res, 405, '', { Allow: 'GET, HEAD' });
  }
  const body = fs.readFileSync(path.join(ROOT, 'private', 'logo', file));
  return send(res, 200, req.method === 'HEAD' ? undefined : body, {
    'Content-Type': MIME[path.extname(file)],
    Vary: 'Cookie'
  });
}

async function handleRequest(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const cfg = config();
  try {
    if (url.pathname === '/admin/logo' || url.pathname === '/logo' || url.pathname.startsWith('/logo/')) {
      return serveLogo(req, res, url);
    }
    if (url.pathname.startsWith('/api/admin/')) {
      const handled = await handleAdminApi(req, res, url, cfg);
      if (handled !== false) return handled;
      return apiError(res, 404, 'API quản trị không tồn tại.');
    }
    if (url.pathname.startsWith('/api/')) {
      const handled = await handlePublicApi(req, res, url, cfg);
      if (handled !== false) return handled;
      return apiError(res, 404, 'API không tồn tại.');
    }
    return serveStatic(req, res, url);
  } catch (error) {
    if (error.code === 'RENAME_LOCKED') {
      return json(res, 423, { success: false, code: error.code, message: blacklist.LOCK_TITLE,
        errors: [blacklist.LOCK_MESSAGE, `BLACKLIST · ${error.uid} · ${error.reason}`] });
    }
    console.error(error);
    return apiError(res, error.status || 500, error.status ? error.message : 'Máy chủ gặp lỗi. Vui lòng thử lại.');
  }
}
const server = http.createServer((req, res) => storage ? storage.run(() => handleRequest(req, res)) : handleRequest(req, res));

(storage ? storage.run(ensureStorage) : ensureStorage()).then(async () => {
  if(!storage){
    const cleanup=()=>logoBoards.call('cleanup').catch(error=>console.error('[Logo backup]',error.message));
    cleanup();setInterval(cleanup,60_000).unref();
  }
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Web đang chạy tại http://localhost:${PORT}`);
    console.log(`Trang quản trị: http://localhost:${PORT}/admin`);
    if (ADMIN_KEY === 'change-me') console.warn('CẢNH BÁO: hãy đặt biến môi trường ADMIN_KEY trước khi đưa web lên mạng.');
  });
}).catch(error => {
  console.error('Không khởi tạo được kho dữ liệu:', error);
  process.exitCode = 1;
});

module.exports = { server, normalizeCustomId, validatePlayers, buildExport };
