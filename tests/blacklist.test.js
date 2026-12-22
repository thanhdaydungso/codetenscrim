'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const { createServer } = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const XLSX = require('xlsx');

const ROOT = path.resolve(__dirname, '..');
const ADMIN = '/api/admin/blacklist';
const PUBLIC = '/api/submissions';
const password = 'test-blacklist-admin';
const teamPayload = (customId, teamName, ...pairs) => ({
  customId, teamName, players: pairs.map(([playerId, playerName]) => ({ playerId, playerName }))
});
const offense = { category: 'hack', reason: 'Gian lận trong giải', evidence: 'https://example.test/clip', note: 'Đã nhận báo cáo' };

async function run() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'scrim-blacklist-'));
  let child, baseUrl, cookie;

  async function call(url, method = 'GET', body, admin = false) {
    const headers = { 'Content-Type': 'application/json' };
    if (admin) headers.Cookie = cookie;
    const response = await fetch(baseUrl + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const result = await response.json();
    return { status: response.status, result, response };
  }

  async function expect(status, ...args) {
    const reply = await call(...args);
    assert.equal(reply.status, status, `${args[1] || 'GET'} ${args[0]}: ${JSON.stringify(reply.result)}`);
    return reply.result.data;
  }

  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  }

  async function start() {
    const probe = createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const { port } = probe.address();
    await new Promise(resolve => probe.close(resolve));
    baseUrl = 'http://127.0.0.1:' + port;
    child = spawn(process.execPath, ['server.js'], {
      cwd: ROOT, windowsHide: true, stdio: 'ignore',
      env: { ...process.env, PORT: String(port), DATA_BACKEND: 'json', DATA_DIR: dir, ADMIN_KEY: password }
    });
    for (let index = 0; index < 120; index += 1) {
      if (child.exitCode !== null) throw new Error('Server exited');
      try { if ((await fetch(baseUrl + '/api/customs')).ok) break; }
      catch {}
      await delay(25);
    }
    const login = await call('/api/admin/login', 'POST', { password });
    assert.equal(login.status, 200);
    cookie = login.response.headers.get('set-cookie').split(';')[0];
  }

  async function denied(url, method, body, admin = false) {
    const reply = await call(url, method, body, admin);
    assert.equal(reply.status, 423, JSON.stringify(reply.result));
    assert.equal(reply.result.code, 'RENAME_LOCKED');
    assert.equal(reply.result.message, 'TÀI KHOẢN BỊ KHÓA ĐỔI CODE TÊN');
    assert.match(reply.result.errors[0], /CUSTOM YN/);
    assert(!JSON.stringify(reply.result).includes(offense.evidence));
  }

  try {
    await start();
    for (const [method, suffix] of [['GET', ''], ['POST', ''], ['POST', '/import'], ['POST', '/quick-apply'], ['PUT', '/123'], ['DELETE', '/123'], ['POST', '/123/lock'], ['POST', '/123/unlock']]) {
      await expect(401, ADMIN + suffix, method);
    }
    await expect(400, ADMIN, 'POST', { ...offense, uid: 123 }, true);

    const original = teamPayload('YN', 'Đội có tài khoản', ['10001', 'YN.CỐ ĐỊNH'], ['10002', 'YN.TEAM']);
    const team = await expect(201, PUBLIC, 'POST', original);
    const url = PUBLIC + '/' + team.editToken;
    const suspect = await expect(201, ADMIN, 'POST', { ...offense, uid: '0010001', characterName: 'Tên nhân vật' }, true);
    assert.equal(suspect.status, 'suspected');
    assert.equal(suspect.uid, '0010001');
    assert.equal(suspect.codeName, original.players[0].playerName);
    assert(Number.isFinite(Date.parse(suspect.addedAt)));
    await expect(409, ADMIN, 'POST', { ...offense, uid: '10001' }, true);
    await expect(200, url, 'PUT', original);
    await expect(400, ADMIN + '/10001/lock', 'POST', {}, true);
    await expect(200, ADMIN + '/10001/lock', 'POST', { expiresAt: null }, true);
    const found = await expect(200, PUBLIC + '/lookup', 'POST', { customId: 'YN', playerId: '10002' });
    assert.equal(found.renameLocked, true);
    assert(!JSON.stringify(found).includes(offense.evidence));
    assert.equal((await expect(200, url)).renameLocked, true);
    const replacement = teamPayload('MP', 'Đội khác', ['10003', 'YN.THAY'], ['10002', 'YN.TEAM']);
    const status = await expect(200, PUBLIC + '/rename-status', 'POST', { ...replacement, editToken: team.editToken });
    assert.deepEqual(status, { renameLocked: true, teamLocked: true });
    await denied(url, 'PUT', replacement);
    await denied(url, 'PUT', { ...original, players: [] });
    await denied(PUBLIC, 'POST', teamPayload('MP', 'Đội mới', ['00010001', 'YN.KHAC']));
    await denied(PUBLIC, 'POST', teamPayload('MP', 'Đội mới', ['10003', 'yn.cố định'.normalize('NFD')]));
    await denied('/api/admin/teams/' + team.submissionId, 'PUT', replacement, true);
    await denied('/api/admin/teams/' + team.submissionId, 'DELETE', undefined, true);
    await denied('/api/admin/import', 'POST', {
      customId: 'MP',
      teams: [teamPayload('MP', 'Đội hợp lệ', ['10004', 'OK']), teamPayload('MP', 'Đội khóa', ['10001', 'YN.THAY'])]
    }, true);
    const mp = await expect(200, '/api/admin/customs/MP/teams', 'GET', undefined, true);
    assert.deepEqual(mp, [], 'A rejected batch must write no teams');
    assert.deepEqual((await expect(200, url)).team.players, original.players);

    const codeEntry = { ...offense, uid: '10007', codeName: 'yn.team', category: 'room-kick' };
    await expect(201, ADMIN, 'POST', codeEntry, true);
    await expect(200, ADMIN + '/10007/lock', 'POST', { expiresAt: null }, true);
    await expect(200, ADMIN + '/10001/unlock', 'POST', undefined, true);
    await denied(url, 'PUT', replacement);
    await denied(PUBLIC, 'POST', teamPayload('MP', 'Đội mới', ['10002', 'YN.KHAC']));
    await expect(200, ADMIN + '/10007', 'DELETE', undefined, true);
    await expect(200, url, 'PUT', original);
    await expect(201, PUBLIC, 'POST', teamPayload('MP', 'Đội bình thường', ['10004', 'OK']));

    const importBatch = (text, file) => expect(201, ADMIN + '/import', 'POST', { ...offense, text, file }, true);
    function file(name, content) { return { name, content: Buffer.from(content).toString('base64') }; }
    const txt = await importBatch('10001\n10008,10008; 10009', file('uids.txt', '\ufeffUID\r\n010009\r\n10010'));
    assert.deepEqual(txt, { added: 3, duplicates: 3 });
    const csv = await importBatch('', file('uids.csv', '\ufeffTên,UID\r\n"Thành viên, A","00010011"\r\nB,"90071992547409930"'));
    assert.deepEqual(csv, { added: 2, duplicates: 0 });
    function workbook(rows, type) {
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Vi phạm');
      return file('uids.' + type, XLSX.write(book, { bookType: type, type: 'buffer' }));
    }
    const xlsx = await importBatch('', workbook([['UID'], ['10012'], ['90071992547409930'], [10013]], 'xlsx'));
    assert.deepEqual(xlsx, { added: 2, duplicates: 1 });
    const xls = await importBatch('', workbook([['UID'], ['10014']], 'xls'));
    assert.deepEqual(xls, { added: 1, duplicates: 0 });
    await expect(400, ADMIN + '/import', 'POST', { ...offense, text: '10018\ninvalid' }, true);
    await expect(400, ADMIN + '/import', 'POST', { ...offense, file: workbook([['UID'], [1234567890123456]], 'xlsx') }, true);

    const updated = { ...offense, uid: '0010001', category: 'room-kick', codeName: 'YN.CỐ ĐỊNH' };
    await expect(200, ADMIN + '/10001', 'PUT', updated, true);
    await expect(400, ADMIN + '/10001', 'PUT', { ...updated, uid: '99999' }, true);
    await expect(200, ADMIN + '/10001/lock', 'POST', { expiresAt: null }, true);
    await stop();
    await start();
    const persisted = await expect(200, ADMIN, 'GET', undefined, true);
    assert.deepEqual(persisted.stats, { total: 9, hack: 8, roomKick: 1 });
    assert(persisted.entries.some(item => item.uid === '00010011'));
    assert(persisted.entries.some(item => item.uid === '90071992547409930' && item.status === 'suspected'));
    assert(persisted.history.some(item => item.uid === '10007' && item.via === 'delete'));
    assert(persisted.history.some(item => item.uid === '0010001' && item.action === 'unlocked'));
    await denied(url, 'PUT', replacement);
    await expect(200, ADMIN + '/10001/unlock', 'POST', undefined, true);
    await expect(200, url, 'PUT', replacement);

    const timedUid = '10012';
    const candidate = teamPayload('XN', 'Đội khóa có hạn', [timedUid, 'XN.CODE']);
    await expect(400, ADMIN + '/' + timedUid + '/lock', 'POST', { expiresAt: '2000-01-01T00:00:00.000Z' }, true);
    const expiresAt = new Date(Date.now() + 1500).toISOString();
    await expect(200, ADMIN + '/' + timedUid + '/lock', 'POST', { expiresAt }, true);
    await denied(PUBLIC, 'POST', candidate);
    await delay(Math.max(0, Date.parse(expiresAt) - Date.now()) + 25);
    await expect(201, PUBLIC, 'POST', candidate);
    const final = await expect(200, ADMIN, 'GET', undefined, true);
    assert.equal(final.entries.find(item => item.uid === timedUid).effectiveStatus, 'expired');

    const yn = await expect(201, PUBLIC, 'POST', teamPayload('YN', 'Đội áp dụng nhanh', ['20001', 'YN.CŨ'], ['20005', 'GIỮ NGUYÊN']));
    const mpQuick = await expect(201, PUBLIC, 'POST', teamPayload('MP', 'Đội cùng UID ở MP', ['20001', 'MP.CŨ']));
    const sameLabel = await expect(201, PUBLIC, 'POST', teamPayload('HV', 'Đội có nhãn giống', ['20002', 'ĐÁ PHÒNG']));
    await expect(201, ADMIN, 'POST', { ...offense, uid: '20001' }, true);
    const teamPath = path.join(dir, 'submissions.json');
    const dataPath = path.join(dir, 'blacklist.json');
    const teamsBeforeQuickApply = await fs.readFile(teamPath, 'utf8');
    const quick = ADMIN + '/quick-apply';
    await expect(400, quick, 'POST', {text:'20001 ĐÁ PHÒNG\n20003'}, true);
    await expect(400, quick, 'POST', {text:'20001 ĐÁ PHÒNG\n020001 CODE KHÁC'}, true);
    await expect(400, quick, 'POST', {text:'20001 ĐÁ PHÒNG\n90071992547409931 UID DÀI'}, true);
    assert.equal(await fs.readFile(teamPath, 'utf8'), teamsBeforeQuickApply);
    const batch = { text: '20001 ĐÁ PHÒNG\r\n020001 ĐÁ PHÒNG\r\n20003 TUẤT\r\n20007 TUẤT' };
    assert.deepEqual(await expect(200, quick, 'POST', batch, true), {uidCount:3, teamCount:2, customCount:2, ynAddedCount:2});
    const lockedYn = await expect(200, PUBLIC + '/' + yn.editToken);
    assert.equal(lockedYn.renameLocked, true);
    assert.deepEqual(lockedYn.team.players, [
      {playerId:'20001', playerName:'ĐÁ PHÒNG'}, {playerId:'20005', playerName:'GIỮ NGUYÊN'}
    ]);
    assert.equal((await expect(200, PUBLIC + '/' + mpQuick.editToken)).team.players[0].playerName, 'ĐÁ PHÒNG');
    assert.equal((await expect(200, PUBLIC + '/' + sameLabel.editToken)).renameLocked, false);
    await expect(200, PUBLIC + '/' + sameLabel.editToken, 'PUT', teamPayload('HV', 'Đội có nhãn giống', ['20002', 'HV.ĐỔI']));
    await denied(PUBLIC + '/' + yn.editToken, 'PUT', teamPayload('YN', 'Đội áp dụng nhanh', ['20005', 'GIỮ NGUYÊN']));
    await denied(PUBLIC, 'POST', teamPayload('HV', 'UID tự thêm ở YN', ['20003', 'CODE MỚI']));
    const exportYn = await call('/api/admin/export/YN', 'GET', undefined, true);
    const exportedCodes = new Map(exportYn.result.PlayerNameList.map(player => [player.PlayerID, player.PlayerNameOverwrite]));
    assert.equal(exportedCodes.get(20001), 'ĐÁ PHÒNG');
    assert.equal(exportedCodes.get(20003), 'TUẤT');
    assert.equal(exportedCodes.get(20007), 'TUẤT');
    const ynNew = await expect(200, PUBLIC + '/lookup', 'POST', {customId:'YN', playerId:'020003'});
    assert.equal(ynNew.renameLocked, true);
    assert.equal(ynNew.team.players[0].playerName, 'TUẤT');
    const ynSecond = await expect(200, PUBLIC + '/lookup', 'POST', {customId:'YN', playerId:'20007'});
    assert.notEqual(ynNew.team.id, ynSecond.team.id, 'An automatically added UID must be independently editable after unlock');
    const afterQuickApply = await expect(200, ADMIN, 'GET', undefined, true);
    assert.equal(afterQuickApply.entries.find(item => item.uid === '20001').evidence, offense.evidence);
    assert.equal(afterQuickApply.entries.find(item => item.uid === '20001').category, 'room-kick');
    assert(afterQuickApply.history.some(item => item.uid === '20003' && item.via === 'quick-apply'));
    assert.deepEqual(await expect(200, quick, 'POST', batch, true), {uidCount:3, teamCount:0, customCount:0, ynAddedCount:0});
    assert.equal((await expect(200, ADMIN, 'GET', undefined, true)).history.length, afterQuickApply.history.length);

    // Simulate a restart between the two offline data writes.
    const pendingPath = path.join(dir, 'blacklist-apply.pending.json');
    const pending = { teams: JSON.parse(await fs.readFile(teamPath, 'utf8')), blacklist: JSON.parse(await fs.readFile(dataPath, 'utf8')) };
    await stop();
    await fs.writeFile(pendingPath, JSON.stringify(pending));
    await fs.writeFile(teamPath, teamsBeforeQuickApply);
    await start();
    assert.equal((await expect(200, PUBLIC + '/' + yn.editToken)).team.players[0].playerName, 'ĐÁ PHÒNG');
    assert.equal((await expect(200, PUBLIC + '/' + yn.editToken)).renameLocked, true);
    await assert.rejects(fs.access(pendingPath), {code:'ENOENT'});
    assert((await fs.readdir(path.join(dir, 'backups'))).some(file => file.endsWith('blacklist-quick-apply-submissions.json')));
    await expect(200, ADMIN + '/20001/unlock', 'POST', undefined, true);
    await expect(200, PUBLIC + '/' + yn.editToken, 'PUT', teamPayload('YN', 'Đội áp dụng nhanh', ['20001', 'YN.TỰ ĐỔI']));
    await expect(200, ADMIN + '/20003/unlock', 'POST', undefined, true);
    await expect(200, PUBLIC + '/' + ynNew.editToken, 'PUT', teamPayload('YN', ynNew.team.teamName, ['20003', 'MỞ KHÓA']));
    assert.equal((await expect(200, PUBLIC + '/' + ynSecond.editToken)).renameLocked, true);
    const codesAfterUnlock = (await expect(200, ADMIN, 'GET', undefined, true)).entries;
    assert.equal(codesAfterUnlock.find(entry => entry.uid === '20001').codeName, 'YN.TỰ ĐỔI');
    assert.equal(codesAfterUnlock.find(entry => entry.uid === '20003').codeName, 'MỞ KHÓA');
    await expect(409, PUBLIC, 'POST', teamPayload('YN', 'Đội trùng UID', ['020003', 'CODE TRÙNG']));
    await expect(200, ADMIN + '/20003', 'PUT', { ...offense, reason: 'Cập nhật lý do' }, true);
    assert.equal((await expect(200, ADMIN, 'GET', undefined, true)).entries.find(entry => entry.uid === '20003').codeName, 'MỞ KHÓA');
    await expect(200, ADMIN + '/20003/lock', 'POST', {expiresAt:null}, true);
    const relocked = await expect(200, ADMIN, 'GET', undefined, true);
    assert.equal(relocked.history[0].codeName, 'MỞ KHÓA');
    await expect(200, ADMIN + '/20003/unlock', 'POST', undefined, true);
    await expect(200, '/api/admin/teams/' + ynNew.team.id, 'DELETE', undefined, true);
    const removedFromYn = await expect(200, PUBLIC + '/lookup', 'POST', {customId:'YN', playerId:'20003'});
    assert.equal(removedFromYn.blacklistOnly, true);
    assert.equal(removedFromYn.team.players[0].playerName, '');

    const manual = { ...offense, uid:'20006', codeName:'CODE THỦ CÔNG' };
    await expect(201, ADMIN, 'POST', manual, true);
    const manualYn = await expect(200, PUBLIC + '/lookup', 'POST', {customId:'YN', playerId:'20006'});
    assert.equal(manualYn.team.players[0].playerName, manual.codeName);
    assert.equal(manualYn.renameLocked, true);
    const ownedStatus = await expect(200, PUBLIC + '/rename-status', 'POST', {
      customId:'MP', editToken:manualYn.editToken, players:[{playerId:'20009',playerName:'THAY THẾ'}]
    });
    assert.deepEqual(ownedStatus, {renameLocked:true,teamLocked:true});
    await denied(PUBLIC + '/' + manualYn.editToken, 'PUT', teamPayload('MP', 'Đội thay thế', ['20009', 'THAY THẾ']));
    await denied(PUBLIC, 'POST', teamPayload('YN', 'Đội khác tại YN', ['020006', 'ĐỔI CODE']));
    await expect(201, PUBLIC, 'POST', teamPayload('MP', 'Đội nghi vấn tại MP', ['20006', 'MP.BÌNH THƯỜNG']));
    await expect(200, ADMIN + '/20006', 'PUT', {...manual, codeName:'CODE SỬA'}, true);
    assert.equal((await expect(200, PUBLIC + '/' + manualYn.editToken)).team.players[0].playerName, 'CODE SỬA');
    assert(!(await expect(200, ADMIN, 'GET', undefined, true)).entries.some(entry => entry.uid === '90071992547409931'));

    const uidOnly = '10008';
    await expect(200, ADMIN + '/' + uidOnly + '/lock', 'POST', {expiresAt:null}, true);
    const foundOnly = await expect(200, PUBLIC + '/lookup', 'POST', {customId:'YN',playerId:uidOnly});
    assert.equal(foundOnly.blacklistOnly, true);
    assert.equal(foundOnly.renameLocked, true);
    assert.equal(foundOnly.editToken, undefined);
    assert.deepEqual(foundOnly.team.players, [{playerId:uidOnly,playerName:''}]);
    assert(!JSON.stringify(foundOnly).includes(offense.evidence));
    const longLookup = await expect(200, PUBLIC + '/lookup', 'POST', {customId:'YN',playerId:'90071992547409930'});
    assert.equal(longLookup.blacklistOnly, true);
    assert.equal(longLookup.team.players[0].playerId, '90071992547409930');

    // An older Blacklist entry with a code is migrated to the real YN roster at startup.
    const legacyData = JSON.parse(await fs.readFile(dataPath, 'utf8'));
    const legacyUid = '20008';
    legacyData.entries[legacyUid] = {
      ...offense, uid:legacyUid, codeName:'CODE TỪ BLACKLIST CŨ',
      status:'verified', expiresAt:null, addedAt:new Date().toISOString(), updatedAt:new Date().toISOString(), ynSynced:true
    };
    legacyData.entries['20001'].codeName = 'BẢN SAO CŨ';
    await stop();
    await fs.writeFile(dataPath, JSON.stringify(legacyData));
    await start();
    const legacy = await expect(200, PUBLIC + '/lookup', 'POST', {customId:'YN',playerId:legacyUid});
    assert(legacy.editToken);
    assert.equal(legacy.team.players[0].playerName, 'CODE TỪ BLACKLIST CŨ');
    assert.equal(legacy.renameLocked, true);
    assert.equal((await expect(200, ADMIN, 'GET', undefined, true)).entries.find(entry => entry.uid === '20001').codeName, 'YN.TỰ ĐỔI');
    const exportedLegacy = await call('/api/admin/export/YN', 'GET', undefined, true);
    assert(exportedLegacy.result.PlayerNameList.some(player => player.PlayerID === 20008 && player.PlayerNameOverwrite === 'CODE TỪ BLACKLIST CŨ'));
    assert(!exportedLegacy.result.PlayerNameList.some(player => player.PlayerID === Number(uidOnly)), 'UID without a code must not block YN export');
    await expect(200, ADMIN + '/' + legacyUid + '/unlock', 'POST', undefined, true);
    await expect(200, PUBLIC + '/' + legacy.editToken, 'PUT', teamPayload('YN', legacy.team.teamName, [legacyUid, 'ĐỔI SAU MỞ KHÓA']));
    await stop();
    await start();
    assert.equal((await expect(200, PUBLIC + '/' + legacy.editToken)).team.players[0].playerName, 'ĐỔI SAU MỞ KHÓA');
    console.log('PASS Blacklist: role restrictions, imports, expiry, shared YN records, legacy sync, lookup-only UIDs, export, unlock and restart.');
  } finally {
    await stop();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
