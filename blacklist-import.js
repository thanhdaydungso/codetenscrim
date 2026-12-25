'use strict';

const { problem, requireUid, uidKey } = require('./blacklist');

const MAX_FILE_BYTES = 2_000_000;
const isUidHeader = value => /^(uid(?: free fire| game)?|id game|playerid|player id|free fire uid)$/i.test(String(value ?? '').trim());

function readText(bytes) {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}

function textUids(text) {
  return text.split(/\r\n?|\n/).filter(line => line.trim() && !isUidHeader(line))
    .flatMap(line => line.trim().split(/[\s,;]+/).filter(Boolean));
}

function sheetUids(data, options) {
  const XLSX = require('xlsx');
  const book = XLSX.read(data, { ...options, raw: true, cellHTML: false, dense: true });
  const uids = [];
  for (const name of book.SheetNames) {
    const sheet = book.Sheets[name];
    const rows = sheet?.['!data'] || [];
    const first = rows.findIndex(row => row?.some(cell => cell?.v !== undefined && String(cell.v).trim()));
    if (first < 0) continue;
    const header = rows[first].findIndex(cell => isUidHeader(cell?.v));
    for (let row = first + Number(header >= 0); row < rows.length; row += 1) {
      const cell = rows[row]?.[header < 0 ? 0 : header];
      if (cell?.f || cell?.F || (cell?.t === 'n' && (!Number.isInteger(cell.v) || cell.v >= 1e15))) {
        throw problem(400, `Trang ${name}, dòng ${row + 1}: định dạng ô UID là Văn bản để giữ nguyên chữ số.`);
      }
      if (cell?.v !== undefined && String(cell.v).trim()) uids.push(String(cell.v));
    }
  }
  return uids;
}

function importUids(body) {
  const text = body?.text ?? '';
  const file = body?.file;
  if (typeof text !== 'string' || text.length > 350_000) throw problem(400, 'Danh sách UID quá dài hoặc không hợp lệ.');
  let values = textUids(text);
  if (file) {
    const type = typeof file.name === 'string' && file.name.toLowerCase().match(/\.(txt|csv|xlsx|xls)$/)?.[1];
    if (!type || typeof file.content !== 'string' || file.content.length > Math.ceil(MAX_FILE_BYTES / 3) * 4
      || !/^[A-Za-z0-9+/]+={0,2}$/.test(file.content)) {
      throw problem(400, 'Chọn tệp TXT, CSV hoặc Excel hợp lệ, tối đa 2 MB.');
    }
    const bytes = Buffer.from(file.content, 'base64');
    if (bytes.length > MAX_FILE_BYTES) throw problem(413, 'Tệp vượt quá 2 MB.');
    try {
      if (type === 'txt') values = values.concat(textUids(readText(bytes)));
      else if (type === 'csv') values = values.concat(sheetUids(readText(bytes), { type: 'string' }));
      else values = values.concat(sheetUids(bytes, { type: 'buffer' }));
    } catch (error) {
      if (error.status) throw error;
      throw problem(400, 'Không đọc được tệp. Kiểm tra lại định dạng và cột UID.');
    }
  }
  if (!values.length) throw problem(400, 'Hãy nhập danh sách UID.');
  return values.map((value, index) => {
    try { return requireUid(value); }
    catch { throw problem(400, `UID ở vị trí ${index + 1} không hợp lệ. Kiểm tra lại danh sách và cột UID.`); }
  });
}

function parseCodeList(text) {
  if (typeof text !== 'string' || text.length > 575_000) {
    throw problem(400, 'Danh sách UID và lý do quá dài hoặc không hợp lệ.');
  }
  const rows = text.split(/\r\n?|\n/);
  const entries = new Map();
  for (let index = 0; index < rows.length; index += 1) {
    const line = rows[index].trim();
    if (!line) continue;
    const [, uid, reason] = line.match(/^(\d{1,64})[ \t]+(.+)$/u) || [];
    if (!uid || reason.length > 300 || /[\u0000-\u001F\u007F<>]/u.test(reason)) {
      throw problem(400, `Dòng ${index + 1}: nhập UID, dấu cách và lý do (tối đa 300 ký tự).`);
    }
    const key = uidKey(uid);
    if (entries.has(key) && entries.get(key).reason !== reason) {
      throw problem(400, `Dòng ${index + 1}: UID ${uid} có hai lý do khác nhau.`);
    }
    if (!entries.has(key)) entries.set(key, { uid, reason });
  }
  if (!entries.size) throw problem(400, 'Hãy dán danh sách UID và lý do.');
  return entries;
}

module.exports = { importUids, parseCodeList };
