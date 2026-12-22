'use strict';

const LOCK_TITLE = 'TÀI KHOẢN BỊ KHÓA ĐỔI CODE TÊN';
const LOCK_MESSAGE = 'Tài khoản của bạn nằm trong danh sách hạn chế của CUSTOM YN. Vui lòng liên hệ quản trị viên để được hỗ trợ.';
const DEFAULT_CODE = 'BLACKLIST';
const CATEGORIES = ['hack', 'room-kick', 'other'];

function problem(status, message) {
  return Object.assign(new Error(message), { status });
}

function uidKey(value) {
  const uid = String(value ?? '').trim();
  return /^\d{1,64}$/.test(uid) ? uid.replace(/^0+(?=\d)/, '') : '';
}

function requireUid(value) {
  if (typeof value !== 'string' || !uidKey(value)) {
    throw problem(400, 'UID phải là chuỗi từ 1 đến 64 chữ số.');
  }
  return value.trim();
}

function entryFields(input) {
  function field(name, limit, multiline = false) {
    const value = input?.[name] ?? '';
    if (typeof value !== 'string' || value.length > limit || value.includes('\u0000')) {
      throw problem(400, `Trường ${name} không hợp lệ hoặc vượt ${limit} ký tự.`);
    }
    return (multiline ? value : value.replace(/[\u0001-\u001F\u007F<>]/g, '')).trim();
  }
  const category = input?.category;
  if (!CATEGORIES.includes(category)) throw problem(400, 'Hãy chọn một loại vi phạm.');
  const reason = field('reason', 300);
  if (!reason) throw problem(400, 'Hãy nhập lý do vi phạm.');
  return {
    category,
    reason,
    codeName: field('codeName', 50),
    characterName: field('characterName', 100),
    note: field('note', 2000, true),
    evidence: field('evidence', 4000, true)
  };
}

function makeEntry(uid, fields, now) {
  return { uid, ...fields, status: 'suspected', expiresAt: null, addedAt: now, updatedAt: now };
}

function isBlacklist(value) {
  return value?.entries && typeof value.entries === 'object' && !Array.isArray(value.entries)
    && Array.isArray(value.history);
}

function effectiveStatus(entry, now) {
  if (entry.status !== 'verified') return entry.status;
  if (entry.expiresAt && Date.parse(entry.expiresAt) <= now) return 'expired';
  return 'locked';
}

function applyLock(entry, expiresAt, now) {
  if (expiresAt === undefined) throw problem(400, 'Hãy chọn khóa vĩnh viễn hoặc nhập thời điểm hết hạn.');
  if (expiresAt !== null && (typeof expiresAt !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(expiresAt)
    || !(Date.parse(expiresAt) > Date.parse(now)))) {
    throw problem(400, 'Thời điểm hết hạn phải hợp lệ và nằm trong tương lai.');
  }
  return { ...entry, status: 'verified', expiresAt: expiresAt && new Date(expiresAt).toISOString(), updatedAt: now };
}

function logLock(blacklist, entry, action, actor, at, via) {
  blacklist.history.push({
    uid: entry.uid, codeName: entry.codeName, reason: entry.reason, expiresAt: entry.expiresAt, action, actor, at, via
  });
}

function ynPlayerCodes(teams) {
  const codes = new Map();
  for (const team of teams) {
    if (team.customId !== 'YN' || team.status !== 'approved') continue;
    for (const player of team.players || []) {
      const uid = uidKey(player.playerId);
      if (uid && player.playerName && !codes.has(uid)) codes.set(uid, player.playerName);
    }
  }
  return codes;
}

function playerEntry(data, player) {
  return data.entries[uidKey(player?.playerId)];
}

function entryCodeName(entry, ynCodes) {
  return ynCodes.get(uidKey(entry.uid)) ?? entry.codeName ?? '';
}

function withYnCode(entry, ynCodes) {
  return { ...entry, codeName: entryCodeName(entry, ynCodes) };
}

function listBlacklist(blacklist, ynCodes) {
  const now = Date.now();
  const entries = Object.values(blacklist.entries).map(entry => ({
    ...withYnCode(entry, ynCodes), effectiveStatus: effectiveStatus(entry, now)
  })).sort((a, b) => b.addedAt.localeCompare(a.addedAt));
  return {
    entries,
    history: [...blacklist.history].reverse(),
    stats: {
      total: entries.length,
      hack: entries.filter(entry => entry.category === 'hack').length,
      roomKick: entries.filter(entry => entry.category === 'room-kick').length
    }
  };
}

function lockCodeList(blacklist, entries, ynCodes, actor, now) {
  let lockCount = 0;
  for (const [key, { uid, codeName }] of entries) {
    const existing = blacklist.entries[key];
    if (existing?.status === 'verified' && !existing.expiresAt && existing.uidOnly && entryCodeName(existing, ynCodes) === codeName) continue;
    const label = codeName.normalize('NFC').toLowerCase();
    const category = label === 'đá phòng' ? 'room-kick'
      : ['hack', 'cheat', 'hack/cheat'].includes(label) ? 'hack' : existing?.category || 'other';
    const entry = existing || makeEntry(uid, entryFields({
      category, reason: 'Khóa đổi code tên theo danh sách BTC.', codeName
    }), now);
    const locked = { ...entry, codeName, category, uidOnly: true, status: 'verified', expiresAt: null, updatedAt: now };
    blacklist.entries[key] = locked;
    logLock(blacklist, locked, 'locked', actor, now, 'quick-apply');
    lockCount += 1;
  }

  return lockCount;
}

function lockMatcher(blacklist, teams, now = Date.now()) {
  const codeKey = value => {
    const key = String(value ?? '').trim().normalize('NFC').toLowerCase();
    return key === DEFAULT_CODE.toLowerCase() ? '' : key;
  };
  const uids = new Set();
  const aliasUids = new Set();
  const codes = new Set();
  let ynCodes;
  for (const entry of Object.values(blacklist.entries)) {
    if (effectiveStatus(entry, now) !== 'locked') continue;
    const uid = uidKey(entry.uid);
    uids.add(uid);
    // Quick-apply codes can be shared labels such as “ĐÁ PHÒNG”.
    if (entry.uidOnly) continue;
    aliasUids.add(uid);
    if (entry.ynSynced || entry.codeName) {
      ynCodes ??= ynPlayerCodes(teams);
      const codeName = entryCodeName(entry, ynCodes);
      const key = codeKey(codeName);
      if (key) codes.add(key);
    }
  }
  if (!aliasUids.size) return player => uids.has(uidKey(player?.playerId));

  const matches = (player, ids, names) => ids.has(uidKey(player?.playerId)) || names.has(codeKey(player?.playerName));
  const linkedUids = new Set(uids);
  const linkedCodes = new Set(codes);
  // Use the saved UID/code pairs, including those in another custom.
  for (const team of teams) {
    for (const player of team.players || []) {
      if (!matches(player, aliasUids, codes)) continue;
      if (uidKey(player.playerId)) linkedUids.add(uidKey(player.playerId));
      if (codeKey(player.playerName)) linkedCodes.add(codeKey(player.playerName));
    }
  }
  return player => matches(player, linkedUids, linkedCodes);
}

module.exports = {
  LOCK_TITLE, LOCK_MESSAGE, DEFAULT_CODE, problem, uidKey, requireUid, entryFields, makeEntry,
  isBlacklist, effectiveStatus, applyLock, logLock, ynPlayerCodes, playerEntry, withYnCode,
  listBlacklist, lockCodeList, lockMatcher
};
