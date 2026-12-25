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
    assert.match(reply.result.errors[1], /BLACKLIST/);
    assert(!JSON.stringify(reply.result).includes(offense.evidence));
  }

  try {
    await start();
    for (const [method, suffix] of [['GET', ''], ['POST', ''], ['POST', '/import'], ['POST', '/quick-apply'], ['PUT', '/123'], ['DELETE', '/123'], ['POST', '/123/lock'], ['POST', '/123/unlock']]) {
      await expect(401, ADMIN + suffix, method);
    }
    await expect(400, ADMIN, 'POST', { ...offense, uid: 123 }, true);

    const teamPath = path.join(dir, 'submissions.json');
    const dataPath = path.join(dir, 'blacklist.json');
    const exportFile = async custom => {
      const reply = await call('/api/admin/export/' + custom, 'GET', undefined, true);
      assert.equal(reply.status, 200);
      assert.equal(reply.result.TeamRegionList.length, 15);
      assert.equal(new Set(reply.result.PlayerNameList.map(p => p.PlayerID)).size, reply.result.PlayerNameList.length);
      return reply.result.PlayerNameList;
    };
    for (let i = 0; i < 8; i++) {
      const players = Array.from({ length: 6 }, (_, j) => [String(1000 + i * 6 + j), 'Player ' + j]);
      await expect(201, PUBLIC, 'POST', teamPayload('YN', 'Team ' + i, ...players));
    }
    const six = '2000 2001 2002 2003 2004 2005';
    await expect(201, ADMIN + '/import', 'POST', { ...offense, text: six }, true);
    assert.equal((await exportFile('YN')).length, 54);
    for (const uid of six.split(' ')) await expect(200, ADMIN + '/' + uid, 'DELETE', undefined, true);
    assert.equal((await exportFile('YN')).length, 48);

    const original = teamPayload('YN', 'Đội có tài khoản', ['10001', 'YN.CỐ ĐỊNH'], ['10002', 'YN.TEAM']);
    original.players[0].playerNation = 'VN';
    const team = await expect(201, PUBLIC, 'POST', original);
    const url = PUBLIC + '/' + team.editToken;
    const mp = teamPayload('MP', 'Đội MP', ['10001', 'MP.CỐ ĐỊNH'], ['10003', 'YN.CỐ ĐỊNH']);
    const mpTeam = await expect(201, PUBLIC, 'POST', mp);
    const before = await fs.readFile(teamPath, 'utf8');
    const suspect = await expect(201, ADMIN, 'POST', { ...offense, uid: '0010001' }, true);
    assert.equal(suspect.uid, '0010001');
    assert(Number.isFinite(Date.parse(suspect.addedAt)));
    await expect(409, ADMIN, 'POST', { ...offense, uid: '10001' }, true);
    const found = await expect(200, PUBLIC + '/lookup', 'POST', { customId: 'MP', playerId: '10001' });
    assert.equal(found.renameLocked, true);
    assert.deepEqual(found.blacklist, [{ uid: '0010001', reason: offense.reason }]);
    assert(!JSON.stringify(found).includes(offense.evidence));
    const status = await expect(200, PUBLIC + '/rename-status', 'POST', { players: [], editToken: team.editToken });
    assert.equal(status.teamLocked, true);
    assert.equal(status.renameLocked, true);
    const adminTeam = '/api/admin/teams/' + team.team.id;
    const edited = structuredClone(original);
    edited.players[0].playerName = 'BTC ĐÃ ĐỔI';
    await denied(adminTeam, 'PUT', edited, true);
    await denied(adminTeam, 'PUT', { ...original, players: [{ ...original.players[0], playerNation: 'HACK' }, original.players[1]] }, true);
    await denied(adminTeam, 'PUT', { ...original, players: original.players.slice(1) }, true);
    await denied(adminTeam, 'PUT', { ...original, customId: 'XN' }, true);
    await denied(adminTeam, 'DELETE', undefined, true);
    const mpAdmin = '/api/admin/teams/' + mpTeam.team.id;
    await denied(mpAdmin, 'PUT', { ...mp, playerNation: 'Đổi mặc định' }, true);
    await denied(mpAdmin, 'PUT', { ...mp, teamName: 'Đổi tên đội' }, true);
    await denied(url, 'PUT', edited);
    await denied(PUBLIC, 'POST', teamPayload('HV', 'Đội HV', ['10001', 'H.V']));
    await denied('/api/admin/import', 'POST', { customId: 'HV', teams: [
      teamPayload('HV', 'Hợp lệ', ['22222', 'Player']), teamPayload('HV', 'Bị khóa', ['00010001', 'Player'])
    ] }, true);
    const adminRows = await expect(200, '/api/admin/customs/YN/teams', 'GET', undefined, true);
    const lockedRow = adminRows.find(row => row.id === team.team.id).players[0];
    assert.equal(lockedRow.blacklistLocked, true);
    assert.equal(lockedRow.blacklistReason, offense.reason);
    assert.equal(lockedRow.playerName, 'YN.CỐ ĐỊNH');
    await expect(200, ADMIN + '/10001/lock', 'POST', { expiresAt: null }, true);
    await expect(200, ADMIN + '/10001/unlock', 'POST', {}, true);
    await denied(adminTeam, 'PUT', edited, true);
    const quick = ADMIN + '/quick-apply';
    const batch = { text: '10001 ĐÁ PHÒNG\n10007 HACK\n10008 GIAN LẬN' };
    await expect(400, quick, 'POST', { text: '10001 HACK\n010001 ĐÁ PHÒNG' }, true);
    assert.deepEqual(await expect(200, quick, 'POST', batch, true), { uidCount: 3, lockCount: 2, duplicates: 1 });
    assert.equal((await expect(200, quick, 'POST', batch, true)).lockCount, 0);
    assert.equal((await exportFile('MP'))[0].PlayerNameOverwrite, offense.reason);
    await expect(200, ADMIN + '/10001', 'PUT', { reason: 'ĐÁ PHÒNG' }, true);
    assert.equal(await fs.readFile(teamPath, 'utf8'), before);
    const added = await expect(201, '/api/admin/customs', 'POST', { name: 'Mới' }, true);
    for (const custom of ['YN', 'MP', 'HV', added.id]) {
      const rows = await exportFile(custom);
      assert.equal(rows.length, { YN: 52, MP: 4 }[custom] ?? 3);
      for (const [id, reason] of [[10001, 'ĐÁ PHÒNG'], [10007, 'HACK'], [10008, 'GIAN LẬN']]) {
        const row = rows.find(p => p.PlayerID === id);
        assert.equal(row.PlayerNameOverwrite, reason);
        assert.equal(row.PlayerNation, reason);
      }
      const preview = await expect(200, '/api/admin/export-preview/' + custom, 'GET', undefined, true);
      assert.deepEqual(preview.players, rows);
      assert.equal(preview.totalPlayers, rows.length);
    }
    assert.equal((await expect(200, PUBLIC + '/' + mpTeam.editToken)).team.players[1].playerName, 'YN.CỐ ĐỊNH');
    const lookup = await expect(200, PUBLIC + '/lookup', 'POST', { customId: 'MP', playerId: '10007' });
    assert.equal(lookup.blacklistOnly, true);
    assert.equal(lookup.renameLocked, true);
    assert.equal(lookup.team.players[0].playerName, 'HACK');
    const reason = 'Lý do riêng ' + 'a'.repeat(65);
    const updated = await expect(200, ADMIN + '/10001', 'PUT', { reason }, true);
    assert.equal(updated.addedAt, suspect.addedAt);
    assert.equal((await exportFile('MP'))[0].PlayerNation, reason);
    assert.equal((await exportFile('YN')).find(p => p.PlayerID === 10001).PlayerNameOverwrite, reason);
    await expect(200, ADMIN + '/10001', 'DELETE', undefined, true);
    await expect(200, ADMIN + '/10007', 'DELETE', undefined, true);
    await expect(200, ADMIN + '/10008', 'DELETE', undefined, true);
    const restored = (await exportFile('YN')).filter(p => p.PlayerID >= 10000);
    assert.equal(restored.length, 2);
    assert.equal(restored[0].PlayerNameOverwrite, 'YN.CỐ ĐỊNH');
    assert.equal(restored[0].PlayerNation, 'VN');
    const restoredMp = (await exportFile('MP'))[0];
    assert.equal(restoredMp.PlayerNameOverwrite, 'MP.CỐ ĐỊNH');
    assert.equal(restoredMp.PlayerNation, mp.teamName);
    assert.equal(await fs.readFile(teamPath, 'utf8'), before);
    await expect(200, adminTeam, 'PUT', edited, true);
    await expect(200, url, 'PUT', original);

    const longId = '90071992547409931';
    const longTeam = teamPayload('HV', 'Đội UID dài', [longId, 'HV.GỐC'], ['90071992547409932', 'HV.KHÁC']);
    await expect(400, PUBLIC, 'POST', teamPayload('HV', 'ID bị làm tròn', [Number(longId), 'Sai ID']));
    const longSaved = await expect(201, PUBLIC, 'POST', longTeam);
    assert.equal(longSaved.team.players[0].playerId, longId);
    await expect(201, ADMIN, 'POST', { uid: '0' + longId, reason: 'HACK' }, true);
    const longLookup = await expect(200, PUBLIC + '/lookup', 'POST', { customId: 'HV', playerId: longId });
    assert.equal(longLookup.renameLocked, true);
    const longAdmin = '/api/admin/teams/' + longSaved.team.id;
    const changedPeer = structuredClone(longTeam);
    changedPeer.players[1].playerName = 'HV.ĐÃ SỬA';
    const peerSaved = await expect(200, longAdmin, 'PUT', changedPeer, true);
    assert.deepEqual(peerSaved.players[0], longSaved.team.players[0]);
    assert.equal(peerSaved.playerNation, longSaved.team.playerNation);
    const longPreview = await expect(200, '/api/admin/export-preview/HV', 'GET', undefined, true);
    assert.deepEqual(longPreview.players.map(player => [player.PlayerID, player.PlayerNameOverwrite]), [
      [longId, 'HACK'], ['90071992547409932', 'HV.ĐÃ SỬA']
    ]);
    const longRaw = await fetch(baseUrl + '/api/admin/export/HV', { headers: { Cookie: cookie } });
    const exact = JSON.parse(await longRaw.text(), (key, value, context) => key === 'PlayerID' ? context.source : value);
    assert.deepEqual(exact.PlayerNameList.map(player => player.PlayerID), [longId, '90071992547409932']);
    await expect(200, ADMIN + '/' + longId, 'DELETE', undefined, true);
    const restoredLong = await expect(200, '/api/admin/export-preview/HV', 'GET', undefined, true);
    assert.equal(restoredLong.players[0].PlayerNameOverwrite, 'HV.GỐC');
    await expect(200, PUBLIC + '/' + longSaved.editToken, 'PUT', changedPeer);

    await expect(201, ADMIN, 'POST', { ...offense, uid: '10001' }, true);

    const importBatch = (text, file) => expect(201, ADMIN + '/import', 'POST', { ...offense, text, file }, true);
    function file(name, content) { return { name, content: Buffer.from(content).toString('base64') }; }
    const txt = await importBatch('10001\n10008,10008; 10009', file('uids.txt', '\ufeffUID\r\n010009\r\n10010'));
    assert.deepEqual(txt, { added: 3, duplicates: 3 });
    await expect(200, ADMIN + '/import', 'POST', { text: '0010001', reason: 'Lý do mới' }, true);
    assert.equal((await exportFile('MP'))[0].PlayerNation, offense.reason);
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
    await stop();
    const storedTeams = JSON.parse(await fs.readFile(teamPath, 'utf8'));
    const storedBlacklist = JSON.parse(await fs.readFile(dataPath, 'utf8'));
    storedBlacklist.entries['10008'].ynSynced = true;
    const timestamp = new Date().toISOString();
    storedTeams.push({
      id: 'placeholder', customId: 'YN', teamSlot: 10, teamName: 'BLACKLIST 10008', playerNation: 'BLACKLIST',
      players: [{ playerId: '10008', playerName: 'BLACKLIST' }], status: 'approved',
      createdAt: timestamp, updatedAt: timestamp
    });
    const duplicate = storedTeams.find(row => row.id === team.team.id);
    storedTeams.push({ ...duplicate, id: 'duplicate', teamSlot: 11, teamName: 'Legacy duplicate',
      players: [{ playerId: '00010001', playerName: 'Existing' }] });
    await fs.writeFile(teamPath, JSON.stringify(storedTeams));
    await fs.writeFile(dataPath, JSON.stringify(storedBlacklist));
    await start();
    const migrated = await expect(200, '/api/admin/customs/YN/teams', 'GET', undefined, true);
    assert(!migrated.some(row => row.id === 'placeholder'));
    assert(migrated.some(row => row.id === 'duplicate'));
    assert.equal((await exportFile('YN')).filter(p => p.PlayerID === 10001).length, 1);
    assert((await fs.readdir(path.join(dir, 'backups'))).some(file => file.endsWith('schema-migration-blacklist.json')));
    assert.equal((await expect(200, ADMIN, 'GET', undefined, true)).stats.total, 9);
    const raw = await fetch(baseUrl + '/api/admin/export/MP', { headers: { Cookie: cookie } });
    assert.match(await raw.text(), /"PlayerID": 90071992547409930,/);
    const preview = await expect(200, '/api/admin/export-preview/MP', 'GET', undefined, true);
    assert(preview.players.some(p => p.PlayerID === '90071992547409930'));
    const saved = await fs.readFile(dataPath, 'utf8');
    const invalidEncoding = Buffer.from(saved);
    invalidEncoding[invalidEncoding.indexOf(offense.reason)] = 0xff;
    for (const invalid of ['{', '{"entries":{"1":{"uid":"1"}},"history":[]}', invalidEncoding, null]) {
      if (invalid === null) await fs.unlink(dataPath);
      else await fs.writeFile(dataPath, invalid);
      for (const path of ['export/YN', 'export-preview/MP', 'export-all']) {
        const failed = await call('/api/admin/' + path, 'GET', undefined, true);
        assert.equal(failed.status, 503);
        assert.equal(failed.response.headers.get('content-disposition'), null);
      }
    }
    await stop();
    await assert.rejects(start(), /Server exited/);
    await fs.writeFile(dataPath, saved);
    await start();
    const many = Array.from({ length: 5001 }, (_, i) => String(50000 + i)).join('\n');
    await importBatch(many);
    assert.equal((await exportFile('XN')).length, 5010);
    await expect(200, ADMIN + '/10001', 'DELETE', undefined, true);
    await expect(409, '/api/admin/export/YN', 'GET', undefined, true);
    console.log('PASS Blacklist: shared UID overlay, admin/public locks, import, restore, restart, long IDs and read failures.');
  } finally {
    await stop();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
