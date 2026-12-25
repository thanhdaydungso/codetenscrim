'use strict';

const LOCK_TITLE = 'TÀI KHOẢN BỊ KHÓA ĐỔI CODE TÊN';
const LOCK_MESSAGE = 'Tài khoản của bạn nằm trong Blacklist chung của tất cả Custom. Vui lòng liên hệ quản trị viên để được hỗ trợ.';
const CATEGORIES = ['hack', 'room-kick', 'fraud', 'other'];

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
  const category = input?.category ?? 'other';
  if (!CATEGORIES.includes(category)) throw problem(400, 'Hãy chọn một loại vi phạm.');
  const reason = field('reason', 300);
  if (!reason) throw problem(400, 'Hãy nhập lý do vi phạm.');
  return {
    category,
    reason,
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
    && Array.isArray(value.history)
    && Object.entries(value.entries).every(([key, entry]) =>
      typeof entry?.uid === 'string' && uidKey(entry.uid) === key &&
      typeof entry.reason === 'string' && entry.reason.trim() &&
      typeof entry.addedAt === 'string' && Number.isFinite(Date.parse(entry.addedAt)));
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
    uid: entry.uid, reason: entry.reason, expiresAt: entry.expiresAt, action, actor, at, via
  });
}

function playerEntry(data, player) {
  return data.entries[uidKey(player?.playerId)];
}

function listBlacklist(blacklist) {
  const now = Date.now();
  const entries = Object.values(blacklist.entries).map(entry => ({
    ...entry, effectiveStatus: effectiveStatus(entry, now)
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

function lockCodeList(blacklist, entries, actor, now) {
  let lockCount = 0;
  for (const [key, { uid, reason }] of entries) {
    const existing = blacklist.entries[key];
    if (existing?.status === 'verified' && !existing.expiresAt && existing.reason === reason) continue;
    const label = reason.normalize('NFC').toUpperCase();
    const category = label === 'ĐÁ PHÒNG' ? 'room-kick'
      : label === 'GIAN LẬN' ? 'fraud'
      : ['HACK', 'CHEAT', 'HACK/CHEAT'].includes(label) ? 'hack' : 'other';
    const entry = existing || makeEntry(uid, entryFields({ category, reason }), now);
    const locked = { ...entry, reason, category, status: 'verified', expiresAt: null, updatedAt: now };
    blacklist.entries[key] = locked;
    logLock(blacklist, locked, 'locked', actor, now, 'quick-apply');
    lockCount += 1;
  }
  return lockCount;
}

module.exports = {
  LOCK_TITLE, LOCK_MESSAGE, problem, uidKey, requireUid, entryFields, makeEntry,
  isBlacklist, effectiveStatus, applyLock, logLock, playerEntry,
  listBlacklist, lockCodeList
};
