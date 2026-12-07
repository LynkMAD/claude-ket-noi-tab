const statusEl = document.getElementById('status');
const listEl = document.getElementById('list');

async function ask(msg) {
  const r = await chrome.runtime.sendMessage(msg);
  if (r && r.error) statusEl.textContent = 'Lỗi: ' + r.error;
  return r || {};
}

async function refresh() {
  const { tabs = {}, bridge, auto } = await ask({ type: 'state' });
  document.getElementById('auto').checked = !!auto;
  const ids = Object.keys(tabs);
  listEl.textContent = '';
  for (const id of ids) {
    const row = document.createElement('div');
    row.className = 'row';
    const s = document.createElement('span');
    s.textContent = (tabs[id].own ? '[Claude mở] ' : '') + (tabs[id].free ? 'Tự do (mọi trang) ' : '') + tabs[id].hosts.join(', ');
    const b = document.createElement('button');
    b.textContent = 'Ngắt';
    b.onclick = async () => { await ask({ type: 'disconnect', tabId: Number(id) }); refresh(); };
    row.append(s, b);
    listEl.append(row);
  }
  statusEl.textContent = ids.length ? ids.length + ' tab đang kết nối. Cầu nối: ' + (bridge ? 'OK' : 'chưa chạy') : 'Chưa kết nối tab nào.';
}

const BLANK = /^(about:blank|(chrome|edge|brave):\/\/(newtab|new-tab-page)\/?)$/;

async function connectTab(free) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = tab.url || tab.pendingUrl || '';
  if (!url || BLANK.test(url)) {
    statusEl.textContent = 'Đang kết nối tab trống...';
    const b = await ask({ type: 'connectBlank', tabId: url ? tab.id : null });
    if (!b.error) setTimeout(refresh, 700);
    return;
  }
  let u;
  try { u = new URL(url); } catch (e) { statusEl.textContent = 'Không đọc được tab này.'; return; }
  if (!/^https?:$/.test(u.protocol)) { statusEl.textContent = 'Chỉ kết nối được trang http / https.'; return; }
  const r = await ask({ type: 'connect', tabId: tab.id, host: u.host, free });
  if (!r.error) setTimeout(refresh, 700);
}
document.getElementById('connect').onclick = () => connectTab(false);
document.getElementById('free').onclick = () => connectTab(true);
document.getElementById('auto').onchange = async (e) => { await ask({ type: 'auto', on: e.target.checked }); refresh(); };
document.getElementById('off').onclick = async () => { await ask({ type: 'disconnectAll' }); refresh(); };
refresh();
