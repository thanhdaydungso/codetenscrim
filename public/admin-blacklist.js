'use strict';

const blacklistApi = '/api/admin/blacklist';
const blacklistCategory = { hack: 'Hack/Cheat', 'room-kick': 'Đá phòng', fraud: 'GIAN LẬN', other: 'Tùy chỉnh' };
const blacklistStatus = {
  suspected: ['Nghi vấn', 'pending'],
  locked: ['Đã xác minh', 'locked'],
  expired: ['Đã xác minh · Hết hạn', 'full'],
  unlocked: ['Đã gỡ xác minh', 'open']
};
let blacklistEntries = [];
let blacklistHistory = [];
let editingBlacklistUid = '';
let lockingBlacklistUid = '';
let entryLimit = 25;
let historyLimit = 25;
let blacklistLoadVersion = 0;

function blacklistNotice(message, type = 'ok') {
  showNotice(message, type, $('#blacklistNotice'));
}

function blacklistRecordUrl(uid, action = '') {
  return `${blacklistApi}/${encodeURIComponent(uid)}${action ? '/' + action : ''}`;
}

function renderBlacklistEntries() {
  const query = $('#blacklistSearch').value.trim().normalize('NFC').toLowerCase();
  const found = blacklistEntries.filter(entry => [
    entry.uid, entry.characterName, entry.reason, blacklistCategory[entry.category]
  ].some(value => String(value ?? '').normalize('NFC').toLowerCase().includes(query)));
  $('#blacklistEntries').innerHTML = found.slice(0, entryLimit).map(entry => {
    const [status, style] = blacklistStatus[entry.effectiveStatus];
    const uid = escapeHtml(entry.uid);
    const detail = (label, value) => value ? `<dt>${label}</dt><dd>${escapeHtml(value)}</dd>` : '';
    const time = entry.expiresAt ? formatDate(entry.expiresAt) : 'Vĩnh viễn';
    return `<article class="blacklist-card" data-blacklist-uid="${uid}">
      <header><h3>UID ${uid}</h3><span class="status ${style}">${status}</span></header>
      <dl>
        ${detail('Loại vi phạm', blacklistCategory[entry.category])}
        ${detail('Lý do', entry.reason)}
        ${detail('Tên nhân vật', entry.characterName)}
        ${detail('Ngày thêm', formatDate(entry.addedAt))}
        ${detail('Thời hạn xác minh', entry.status === 'verified' ? time : '')}
        ${detail('Ghi chú', entry.note)}
        ${detail('Bằng chứng', entry.evidence)}
      </dl>
      <div class="actions">
        <button class="button secondary" type="button" data-blacklist-action="edit">SỬA</button>
        <button class="button secondary" type="button" data-blacklist-action="lock">${entry.effectiveStatus === 'locked' ? 'ĐỔI THỜI HẠN' : 'XÁC MINH'}</button>
        ${entry.effectiveStatus === 'locked' ? '<button class="button success" type="button" data-blacklist-action="unlock">GỠ XÁC MINH</button>' : ''}
        <button class="button danger" type="button" data-blacklist-action="delete">XÓA</button>
      </div>
    </article>`;
  }).join('') || `<div class="empty-state">${query ? 'Không tìm thấy tài khoản.' : 'Chưa có tài khoản trong Blacklist.'}</div>`;
  $('#moreBlacklistEntries').hidden = found.length <= entryLimit;
}

function renderBlacklistHistory() {
  $('#blacklistHistory').innerHTML = blacklistHistory.slice(0, historyLimit).map(event => {
    const time = event.expiresAt ? formatDate(event.expiresAt) : 'Vĩnh viễn';
    const label = event.action === 'locked' ? 'Khóa' : event.via === 'delete' ? 'Mở khóa khi xóa' : 'Mở khóa';
    return `<article class="blacklist-card">
      <p><strong>${label} · UID ${escapeHtml(event.uid)}</strong></p>
      <p>${escapeHtml(event.actor)} · ${escapeHtml(formatDate(event.at))}</p>
      ${event.action === 'locked' ? `<p>Thời hạn xác minh · ${escapeHtml(time)}</p>` : ''}
      <p>${escapeHtml(event.reason)}</p>
    </article>`;
  }).join('') || '<div class="empty-state">Chưa có thao tác khóa hoặc mở khóa.</div>';
  $('#moreBlacklistHistory').hidden = blacklistHistory.length <= historyLimit;
}

async function loadBlacklistView(message = '') {
  const version = ++blacklistLoadVersion;
  try {
    const { data } = await api(blacklistApi);
    if (version !== blacklistLoadVersion) return;
    blacklistEntries = data.entries;
    blacklistHistory = data.history;
    $('#blacklistTotal').textContent = data.stats.total;
    $('#blacklistHack').textContent = data.stats.hack;
    $('#blacklistRoomKick').textContent = data.stats.roomKick;
    renderBlacklistEntries();
    renderBlacklistHistory();
    if (message) blacklistNotice(message);
  } catch (error) {
    if (version === blacklistLoadVersion) blacklistNotice([message, error.message].filter(Boolean).join(' '), 'bad');
  }
}

function setBlacklistEditor(entry) {
  const form = $('#blacklistEntryForm');
  form.reset();
  editingBlacklistUid = entry?.uid || '';
  if (entry) {
    for (const name of ['uid', 'characterName', 'category', 'reason', 'note', 'evidence']) {
      form.elements[name].value = entry[name] ?? '';
    }
  }
  $('#blacklistUid').readOnly = Boolean(entry);
  $('#blacklistFormTitle').textContent = entry ? `Sửa UID ${entry.uid}` : 'Thêm tài khoản';
  $('#saveBlacklistEntry').textContent = entry ? 'LƯU THAY ĐỔI' : 'THÊM VÀO BLACKLIST';
  $('#cancelBlacklistEdit').hidden = !entry;
}

function setExpiryControl() {
  const temporary = $('#blacklistLockType').value === 'temporary';
  $('#blacklistExpiryField').hidden = !temporary;
  $('#blacklistExpiry').required = temporary;
}

function setBlacklistLockForm(entry) {
  const form = $('#blacklistLockForm');
  form.reset();
  lockingBlacklistUid = entry?.uid || '';
  form.hidden = !entry;
  if (entry) {
    $('#blacklistLockTitle').textContent = `Xác minh UID ${entry.uid}`;
    if (entry.effectiveStatus === 'locked' && entry.expiresAt) {
      const expires = new Date(entry.expiresAt);
      const local = new Date(expires.getTime() - expires.getTimezoneOffset() * 60_000);
      $('#blacklistLockType').value = 'temporary';
      $('#blacklistExpiry').value = local.toISOString().slice(0, 16);
    }
  }
  setExpiryControl();
}

function clearBlacklistView() {
  blacklistLoadVersion += 1;
  blacklistEntries = [];
  blacklistHistory = [];
  entryLimit = 25;
  historyLimit = 25;
  setBlacklistEditor();
  setBlacklistLockForm();
  $('#blacklistQuickForm').reset();
  $('#blacklistImportForm').reset();
  $('#blacklistSearch').value = '';
  $('#blacklistNotice').className = 'notice';
  for (const name of ['Total', 'Hack', 'RoomKick']) $('#blacklist' + name).textContent = '0';
  renderBlacklistEntries();
  renderBlacklistHistory();
}

async function runBlacklistAction(button, action) {
  button.disabled = true;
  try {
    const result = await action();
    await loadBlacklistView(result.message);
  } catch (error) {
    blacklistNotice(error.message, 'bad');
  } finally { button.disabled = false; }
}

function encodeBlacklistFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(new Error('Không đọc được tệp đã chọn.'));
    reader.readAsDataURL(file);
  });
}

for (const form of [$('#blacklistEntryForm'), $('#blacklistImportForm')]) {
  const { category, reason } = form.elements;
  category.addEventListener('change', () => {
    reason.value = category.value === 'other' ? '' : category.selectedOptions[0].textContent;
    if (category.value === 'other') reason.focus();
  });
}

$('#blacklistEntryForm').addEventListener('submit', event => {
  event.preventDefault();
  const fields = Object.fromEntries(new FormData(event.currentTarget));
  const uid = editingBlacklistUid;
  runBlacklistAction($('#saveBlacklistEntry'), async () => {
    const result = await api(uid ? blacklistRecordUrl(uid) : blacklistApi, {
      method: uid ? 'PUT' : 'POST', body: JSON.stringify(fields)
    });
    setBlacklistEditor();
    return result;
  });
});

$('#blacklistQuickForm').addEventListener('submit', event => {
  event.preventDefault();
  const form = event.currentTarget;
  const text = form.elements.text.value;
  runBlacklistAction(event.submitter || form.querySelector('[type=submit]'), async () => {
    const result = await api(blacklistApi + '/quick-apply', { method: 'POST', body: JSON.stringify({ text }) });
    if (form.elements.text.value === text) form.reset();
    return result;
  });
});

$('#blacklistImportForm').addEventListener('submit', event => {
  event.preventDefault();
  const form = event.currentTarget;
  const fields = Object.fromEntries(new FormData(form));
  const file = $('#blacklistFile').files[0];
  runBlacklistAction(event.submitter || form.querySelector('[type=submit]'), async () => {
    if (file?.size > 2_000_000) throw new Error('Tệp vượt quá 2 MB.');
    if (file) fields.file = { name: file.name, content: await encodeBlacklistFile(file) };
    const result = await api(blacklistApi + '/import', { method: 'POST', body: JSON.stringify(fields) });
    form.reset();
    return result;
  });
});

$('#blacklistLockForm').addEventListener('submit', event => {
  event.preventDefault();
  const uid = lockingBlacklistUid;
  const expiry = $('#blacklistExpiry').value;
  runBlacklistAction(event.submitter || event.currentTarget.querySelector('[type=submit]'), async () => {
    const expiresAt = $('#blacklistLockType').value === 'temporary' ? new Date(expiry).toISOString() : null;
    const result = await api(blacklistRecordUrl(uid, 'lock'), { method: 'POST', body: JSON.stringify({ expiresAt }) });
    setBlacklistLockForm();
    return result;
  });
});

$('#blacklistEntries').addEventListener('click', event => {
  const button = event.target.closest('[data-blacklist-action]');
  if (!button) return;
  const uid = button.closest('[data-blacklist-uid]').dataset.blacklistUid;
  const entry = blacklistEntries.find(item => item.uid === uid);
  const action = button.dataset.blacklistAction;
  if (action === 'edit') {
    setBlacklistEditor(entry);
    $('#blacklistReason').focus();
  } else if (action === 'lock') {
    setBlacklistLockForm(entry);
    $('#blacklistLockType').focus();
  } else if (action === 'delete' && confirm(`Xóa UID ${uid} khỏi Blacklist?`)) {
    runBlacklistAction(button, async () => {
      const result = await api(blacklistRecordUrl(uid), { method: 'DELETE' });
      if (editingBlacklistUid === uid) setBlacklistEditor();
      if (lockingBlacklistUid === uid) setBlacklistLockForm();
      return result;
    });
  } else if (action === 'unlock') {
    runBlacklistAction(button, () => api(blacklistRecordUrl(uid, 'unlock'), { method: 'POST' }));
  }
});

$('#refreshBlacklist').addEventListener('click', () => loadBlacklistView('Đã làm mới Blacklist.'));
$('#cancelBlacklistEdit').addEventListener('click', () => setBlacklistEditor());
$('#cancelBlacklistLock').addEventListener('click', () => setBlacklistLockForm());
$('#blacklistLockType').addEventListener('change', setExpiryControl);
$('#blacklistSearch').addEventListener('input', () => { entryLimit = 25; renderBlacklistEntries(); });
$('#moreBlacklistEntries').addEventListener('click', () => { entryLimit += 25; renderBlacklistEntries(); });
$('#moreBlacklistHistory').addEventListener('click', () => { historyLimit += 25; renderBlacklistHistory(); });
if (onBlacklistPage) {
  document.title = 'Blacklist · Bảng điều khiển BTC';
  document.querySelector('a[href="/admin/blacklist"]').setAttribute('aria-current', 'page');
}
