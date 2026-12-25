'use strict';

const $ = selector => document.querySelector(selector);
const memberList = $('#memberList');
const notice = $('#notice');
let currentCustom = null;
let config = { maxPlayersPerTeam: 6 };
let activeEditToken = '';
let blacklistLookupOnly = false;
let busy = false;
let renameLocked = false;
let lockedTeam = false;
let checkTimer;
let checkVersion = 0;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function uidKey(value) {
  return value.trim().replace(/^0+(?=\d)/, '');
}

function customIdFromUrl() {
  const match = location.pathname.match(/^\/custom\/([^/]+)/);
  return match ? decodeURIComponent(match[1]).toUpperCase() : new URLSearchParams(location.search).get('custom')?.toUpperCase();
}

function showNotice(message, type = 'ok', html = false) {
  notice.className = `notice show ${type}`;
  if (html) notice.innerHTML = message; else notice.textContent = message;
  notice.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function api(path, options = {}) {
  document.dispatchEvent(new Event('ui-request-start'));
  try {
    const response = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
    const result = await response.json();
    if (!response.ok || !result.success) {
      const detail = result.errors?.length ? ` ${result.errors.join(' ')}` : '';
      throw Object.assign(new Error((result.message || 'Yêu cầu thất bại.') + detail), {
        code: result.code, status: response.status
      });
    }
    return result;
  } finally { document.dispatchEvent(new Event('ui-request-end')); }
}

function addMember(player = {}) {
  if (memberList.children.length >= config.maxPlayersPerTeam) return showNotice(`Tối đa ${config.maxPlayersPerTeam} thành viên.`, 'bad');
  const row = document.createElement('div');
  row.className = 'member-row';
  row.innerHTML = `
    <span class="member-number">${memberList.children.length + 1}</span>
    <div class="field"><label>ID GAME *</label><input class="player-id" aria-label="ID game" inputmode="numeric" autocomplete="off" placeholder="992836236" value="${escapeHtml(player.playerId || '')}"></div>
    <div class="field"><label>TÊN INGAME *</label><input class="player-name" aria-label="Tên ingame" maxlength="50" autocomplete="off" placeholder="NVT.KHADA" value="${escapeHtml(player.playerName || '')}"></div>
    <button class="icon-button remove-member" type="button" aria-label="Xóa thành viên">×</button>`;
  memberList.appendChild(row);
  renumber();
}

function renumber() {
  [...memberList.children].forEach((row, index) => { row.querySelector('.member-number').textContent = index + 1; });
  $('#memberLimit').textContent = memberList.children.length + ' / ' + config.maxPlayersPerTeam + ' thành viên';
  $('#addMember').disabled = lockedTeam || memberList.children.length >= config.maxPlayersPerTeam;
}

function setRenameState(locked, teamLocked = false, entries = []) {
  $('#blacklistReasons').textContent = entries.map(entry => 'BLACKLIST · ' + entry.uid + ' · ' + entry.reason).join('\n');
  renameLocked = locked;
  lockedTeam = teamLocked;
  $('#renameLockNotice').hidden = !locked;
  $('#teamName').readOnly = teamLocked;
  $('#parseQuick').disabled = teamLocked;
  const blockedIds = new Set(entries.map(entry => uidKey(entry.uid)));
  for (const row of memberList.children) {
    const id = row.querySelector('.player-id');
    id.readOnly = teamLocked;
    row.querySelector('.player-name').readOnly = teamLocked || blockedIds.has(uidKey(id.value));
  }
  memberList.querySelectorAll('.remove-member').forEach(button => { button.disabled = teamLocked; });
  renumber();
  updateFormButtons();
}

function updateFormButtons() {
  const disabled = busy || renameLocked;
  $('#submitButton').disabled = disabled || Boolean(currentCustom?.locked);
  $('#updateButton').disabled = disabled || blacklistLookupOnly;
}

async function checkRenameState(version) {
  if (!currentCustom) return;
  try {
    const { data } = await api('/api/submissions/rename-status', {
      method: 'POST', body: JSON.stringify({ customId: currentCustom.id, players: collectTeam().players, editToken: activeEditToken })
    });
    if (version === checkVersion) setRenameState(data.renameLocked, data.teamLocked, data.blacklist);
  } catch (error) {
    if (version === checkVersion && document.activeElement === $('#checkRenameLock')) showNotice(error.message, 'bad');
  }
}

function scheduleRenameCheck() {
  clearTimeout(checkTimer);
  const version = ++checkVersion;
  checkTimer = setTimeout(() => checkRenameState(version), 300);
}

function collectTeam() {
  return {
    customId: currentCustom.id,
    teamName: $('#teamName').value.trim(),
    players: [...memberList.querySelectorAll('.member-row')].map(row => ({
      playerId: row.querySelector('.player-id').value.trim(),
      playerName: row.querySelector('.player-name').value.trim()
    }))
  };
}

function validateClient(team) {
  const errors = [];
  if (team.teamName.length < 2 || team.teamName.length > 40) errors.push('Tên team phải có từ 2 đến 40 ký tự.');
  if (!team.players.length) errors.push('Phải có ít nhất 1 thành viên.');
  const seen = new Set();
  team.players.forEach((player, index) => {
    if (!/^\d{1,64}$/.test(player.playerId)) errors.push(`Thành viên ${index + 1}: ID phải gồm 1 đến 64 chữ số.`);
    if (!player.playerName) errors.push(`Thành viên ${index + 1}: thiếu tên ingame.`);
    const uid = uidKey(player.playerId);
    if (seen.has(uid)) errors.push(`ID ${player.playerId} bị trùng trong đội.`);
    seen.add(uid);
  });
  return errors;
}

function parseQuickLine(raw, lineNumber) {
  const line = raw.trim();
  if (!line) return null;
  const matches = [...line.matchAll(/\d+/g)].filter(match => match[0].length >= 5);
  if (matches.length !== 1) return { error: matches.length ? 'Có nhiều ID, mỗi dòng chỉ nhập một người.' : 'Không tìm thấy ID dạng số.', lineNumber, raw };
  const match = matches[0];
  const id = match[0];
  const name = `${line.slice(0, match.index)} ${line.slice(match.index + id.length)}`
    .replace(/^[\s.|,:;\-–—]+|[\s.|,:;\-–—]+$/g, '').trim();
  if (!name) return { error: 'Không tìm thấy tên ingame.', lineNumber, raw };
  if (id.length > 64) return { error: 'ID vượt quá 64 chữ số.', lineNumber, raw };
  return { playerId: id, playerName: name, lineNumber };
}

function parseQuick() {
  const lines = $('#quickInput').value.split(/\r?\n/);
  let teamName = '';
  let start = 0;
  const first = lines.findIndex(line => line.trim());
  if (first >= 0 && !/\d{5,}/.test(lines[first])) { teamName = lines[first].trim(); start = first + 1; }
  const parsed = lines.map((line, index) => index < start ? null : parseQuickLine(line, index + 1)).filter(Boolean);
  const errors = parsed.filter(item => item.error);
  const players = parsed.filter(item => !item.error);
  const duplicateIds = new Set();
  const seen = new Set();
  players.forEach(player => {
    const uid = uidKey(player.playerId);
    if (seen.has(uid)) duplicateIds.add(player.playerId);
    seen.add(uid);
  });
  duplicateIds.forEach(id => errors.push({ lineNumber: '—', raw: id, error: 'ID bị trùng trong ô nhập nhanh.' }));
  if (errors.length) {
    $('#parseErrors').innerHTML = errors.map(item => `<div>Dòng ${item.lineNumber}: ${escapeHtml(item.raw)} — ${escapeHtml(item.error)}</div>`).join('');
    return showNotice(`Có ${errors.length} dòng không đọc được. Dữ liệu chưa được điền.`, 'bad');
  }
  if (!players.length) return showNotice('Ô nhập nhanh chưa có thành viên hợp lệ.', 'bad');
  if (players.length > config.maxPlayersPerTeam) return showNotice(`Danh sách vượt tối đa ${config.maxPlayersPerTeam} thành viên.`, 'bad');
  if (teamName) $('#teamName').value = teamName.slice(0, 40);
  memberList.innerHTML = '';
  players.forEach(addMember);
  $('#parseErrors').innerHTML = '';
  showNotice(`Đã đọc ${players.length} thành viên và điền vào biểu mẫu.`);
  scheduleRenameCheck();
}

async function submit(isUpdate) {
  if (busy || renameLocked) return;
  const team = collectTeam();
  const errors = validateClient(team);
  if (errors.length) return showNotice(errors.join(' '), 'bad');
  if (isUpdate && !activeEditToken) return showNotice('Hãy nhập ID thành viên và tải đội trước khi cập nhật.', 'bad');
  busy = true;
  checkVersion += 1;
  updateFormButtons();
  try {
    const result = await api(isUpdate ? `/api/submissions/${activeEditToken}` : '/api/submissions', {
      method: isUpdate ? 'PUT' : 'POST', body: JSON.stringify(team)
    });
    if (!isUpdate) {
      activeEditToken = result.data.editToken;
      blacklistLookupOnly = false;
      $('#editPlayerId').value = team.players[0].playerId;
      showNotice(result.message);
    } else showNotice(result.message);
  } catch (error) {
    if (error.code === 'RENAME_LOCKED') {
      notice.className = 'notice';
      setRenameState(true, lockedTeam);
      $('#blacklistReasons').textContent = error.message;
      $('#renameLockNotice').scrollIntoView({ behavior: 'smooth', block: 'center' });
      scheduleRenameCheck();
    } else showNotice(error.message, 'bad');
  }
  finally {
    busy = false;
    updateFormButtons();
  }
}

async function loadEdit() {
  if (busy || !currentCustom) return;
  const playerId = $('#editPlayerId').value.trim();
  if (!/^\d{1,64}$/.test(playerId)) {
    return showNotice('ID game không hợp lệ.', 'bad');
  }
  busy = true;
  checkVersion += 1;
  updateFormButtons();
  $('#loadEdit').disabled = true;
  try {
    const result = await api('/api/submissions/lookup', { method: 'POST', body: JSON.stringify({ customId: currentCustom.id, playerId }) });
    checkVersion += 1;
    activeEditToken = result.data.editToken || '';
    blacklistLookupOnly = Boolean(result.data.blacklistOnly);
    $('#teamName').value = result.data.team.teamName;
    memberList.innerHTML = '';
    result.data.team.players.forEach(addMember);
    setRenameState(result.data.renameLocked, result.data.renameLocked, result.data.blacklist);
    if (result.data.renameLocked) {
      notice.className = 'notice';
      $('#renameLockNotice').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else showNotice('Đã tải thông tin đội. Bạn có thể chỉnh sửa rồi bấm “Cập nhật thông tin”.');
  } catch (error) {
    if (blacklistLookupOnly && error.status === 404) {
      // A Blacklist-only lookup has no saved team to restore.
      blacklistLookupOnly = false;
      $('#teamName').value = '';
      memberList.innerHTML = '';
      addMember({ playerId });
      setRenameState(false);
      return showNotice('UID này chưa có đội trong Custom. Bạn có thể đăng ký đội mới.');
    }
    if (!lockedTeam) activeEditToken = '';
    if (error.code === 'RENAME_LOCKED') {
      notice.className = 'notice';
      setRenameState(true, lockedTeam);
      $('#blacklistReasons').textContent = error.message;
      $('#renameLockNotice').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else showNotice(error.message, 'bad');
  } finally {
    busy = false;
    updateFormButtons();
    $('#loadEdit').disabled = false;
  }
}

memberList.addEventListener('click', event => {
  const button = event.target.closest('.remove-member');
  if (!button) return;
  if (memberList.children.length <= 1) return showNotice('Đội phải có ít nhất 1 thành viên.', 'bad');
  button.closest('.member-row').remove();
  renumber();
  scheduleRenameCheck();
});
memberList.addEventListener('input', scheduleRenameCheck);
$('#addMember').addEventListener('click', () => addMember());
$('#parseQuick').addEventListener('click', parseQuick);
$('#teamForm').addEventListener('submit', event => { event.preventDefault(); submit(false); });
$('#updateButton').addEventListener('click', () => submit(true));
$('#loadEdit').addEventListener('click', loadEdit);
$('#checkRenameLock').addEventListener('click', () => {
  if (blacklistLookupOnly) loadEdit();
  else checkRenameState(++checkVersion);
});

(async function init() {
  const id = customIdFromUrl();
  if (!id) return showNotice('Chọn một custom để nhập danh sách team.', 'bad');
  try {
    const [configResult, customResult] = await Promise.all([api('/api/config'), api(`/api/customs/${encodeURIComponent(id)}`)]);
    config = configResult.data;
    currentCustom = customResult.data;
    $('#pageTitle').textContent = `THÔNG TIN CUSTOM ${currentCustom.name}`;
    document.title = `Custom ${currentCustom.name} · Cổng quản lý code tên`;
    $('#memberLimit').textContent = `Tối đa ${config.maxPlayersPerTeam} người`;
    const labels = { open: 'CÒN CHỖ', full: 'ĐÃ ĐẦY', locked: 'ĐÃ KHÓA' };
    $('#customAvailability').textContent = labels[currentCustom.status];
    $('#customAvailability').className = `status ${currentCustom.status}`;
    $('#formShell').hidden = false;
    addMember();
    if (!currentCustom.available) {
      $('#submitButton').disabled = true;
      showNotice('Custom đã bị BTC khóa.', 'bad');
    }
  } catch (error) { showNotice(error.message, 'bad'); }
})();
