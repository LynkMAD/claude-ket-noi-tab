// Chỉ thao tác trong tab người dùng đã bấm Kết nối, và chỉ trên tên miền đã kết nối của tab đó.
// Tab kết nối kiểu tự do (hoặc từ tab trống) được mở mọi trang http/https công khai, trừ máy này và mạng nội bộ.
// Công tắc "Cho Claude tự kết nối" bật sẵn: Claude được tự mở tab RIÊNG (kiểu tự do) và tự ngắt;
// không tự gắn vào tab có sẵn của người dùng. Tắt công tắc là ngắt các tab Claude tự mở.
// Claude xem/chụp/cuộn, bấm bằng chuột thật (CDP), gõ chữ vào ô thường, nhấn một số phím, chọn mục <select>,
// lùi/tiến/tải lại trang. Có chặn: nút xoá/lưu/gửi/thanh toán/mua/đăng xuất…, nút submit trong form, Enter gửi form,
// gõ vào ô mật khẩu/thẻ/OTP, bấm vào khung nhúng khác trang (iframe).
// Không chạy mã JavaScript tuỳ ý, không đọc cookie / mật khẩu đã lưu, không trả giá trị ô mật khẩu/thẻ.
const BRIDGE = 'http://127.0.0.1:9444';
let polling = false;
let bridgeOk = false;
const focusOn = new Set(); // tab đã bật giả lập focus (xem focusEmu)

async function getTabs() { return (await chrome.storage.session.get('tabs')).tabs || {}; }
async function setTabs(t) { await chrome.storage.session.set({ tabs: t }); }

// Mặc định bật; người dùng bỏ tích trong popup để tắt
async function isAuto() { return (await chrome.storage.local.get('auto')).auto !== false; }

async function setAuto(on) {
  await chrome.storage.local.set({ auto: on });
  if (on) { poll(); return; }
  const t = await getTabs();
  for (const id of Object.keys(t)) if (t[id].own) await disconnect(Number(id));
}

async function connect(tabId, host, free, own) {
  const t = await getTabs();
  if (t[tabId]) {
    if (host && !t[tabId].hosts.includes(host)) t[tabId].hosts.push(host);
    if (free) t[tabId].free = true;
  } else {
    await chrome.debugger.attach({ tabId }, '1.3');
    t[tabId] = { hosts: host ? [host] : [], free: !!free, own: !!own };
  }
  await setTabs(t);
  poll();
}

function sleep(ms) { return new Promise((ok) => setTimeout(ok, ms)); }

// Tab Claude tự mở được ghi vào storage.local (storage.session bị xoá khi extension tải lại),
// để còn đóng được các tab này sau khi tải lại. Số tab chỉ có nghĩa trong một phiên Chrome.
async function ownList() { return (await chrome.storage.local.get('ownTabs')).ownTabs || []; }
async function ownAdd(id) {
  const l = await ownList();
  if (!l.includes(id)) { l.push(id); await chrome.storage.local.set({ ownTabs: l }); }
}
async function ownDel(id) { await chrome.storage.local.set({ ownTabs: (await ownList()).filter((x) => x !== id) }); }
async function closeOwnTabs() {
  const l = await ownList();
  for (const id of l) {
    try { await chrome.debugger.detach({ tabId: id }); } catch (e) { /* đã ngắt */ }
    try { await chrome.tabs.remove(id); } catch (e) { /* tab đã đóng */ }
  }
  await chrome.storage.local.set({ ownTabs: [] });
  const t = await getTabs();
  for (const id of l) delete t[id];
  await setTabs(t);
  return l.length;
}
chrome.tabs.onRemoved.addListener((id) => { ownDel(id); });

// Trang chrome:// (tab mới) không gắn debugger được, nên chuyển sang about:blank trước.
// tabId = null: không rõ tab hiện tại là gì thì mở tab mới, không đè lên tab của người dùng.
async function connectBlank(tabId, own) {
  // Tab Claude tự mở nằm ở nền, không giành màn hình của người dùng
  if (tabId === null) {
    tabId = (await chrome.tabs.create({ url: 'about:blank', active: !own })).id;
    if (own) await ownAdd(tabId);   // ghi ngay, kể cả khi gắn kết nối thất bại
  } else await chrome.tabs.update(tabId, { url: 'about:blank' });
  let last;
  for (let i = 0; i < 20; i++) {
    await sleep(150);
    try { await connect(tabId, '', true, own); return tabId; } catch (e) { last = e; }
  }
  throw last;
}

// Địa chỉ máy này / mạng nội bộ: không cho tab tự do mở
function isPrivate(h) {
  h = h.toLowerCase().replace(/[.]$/, '');
  return !h.includes('.') || h.includes(':') || /[.](localhost|local|internal|lan)$/.test(h)
    || /^(0|10|127)[.]|^169[.]254[.]|^192[.]168[.]|^172[.](1[6-9]|2[0-9]|3[01])[.]|^100[.](6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])[.]/.test(h);
}

function allowed(entry, u) {
  if (!/^https?:$/.test(u.protocol)) return false;
  return entry.hosts.includes(u.host) || (!!entry.free && !isPrivate(u.hostname));
}

async function disconnect(tabId) {
  const t = await getTabs();
  delete t[tabId];
  await setTabs(t);
  focusOn.delete(tabId);
  try { await chrome.debugger.detach({ tabId }); } catch (e) { /* đã ngắt */ }
}

// Người dùng bấm Huỷ trên thanh cảnh báo của Chrome hoặc đóng tab
chrome.debugger.onDetach.addListener(async (src) => {
  focusOn.delete(src.tabId);
  const t = await getTabs();
  delete t[src.tabId];
  await setTabs(t);
});

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.tab) return false;
  (async () => {
    if (m.type === 'connect') await connect(m.tabId, m.host, !!m.free);
    else if (m.type === 'connectBlank') await connectBlank(m.tabId);
    else if (m.type === 'auto') await setAuto(!!m.on);
    else if (m.type === 'disconnect') await disconnect(m.tabId);
    else if (m.type === 'disconnectAll') for (const id of Object.keys(await getTabs())) await disconnect(Number(id));
    return { tabs: await getTabs(), bridge: bridgeOk, auto: await isAuto() };
  })().then(reply, (e) => reply({ error: String((e && e.message) || e) }));
  return true;
});

function cdp(tabId, method, params) { return chrome.debugger.sendCommand({ tabId }, method, params || {}); }

// Mọi hàm trong inPage nhận thư viện dùng chung L (pageLib) làm tham số đầu tiên.
async function run(tabId, fn, ...args) {
  const r = await cdp(tabId, 'Runtime.evaluate', { expression: `(${fn})((${pageLib})(), ...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text);
  return r.result.value;
}

async function currentUrl(tabId) { return new URL((await cdp(tabId, 'Page.getFrameTree')).frameTree.frame.url); }

// Trang có thể đã chuyển sang nơi chưa kết nối giữa chừng (sau Enter, sau khi chờ…)
async function guard(tabId) {
  const t = await getTabs();
  if (!t[tabId]) throw new Error('Tab chưa được kết nối');
  const u = await currentUrl(tabId);
  if (!allowed(t[tabId], u)) throw new Error('Tab đang ở trang chưa kết nối: ' + (u.host || u.href));
}

// ---- Chuột / bàn phím thật qua CDP (toạ độ CSS px trong khung nhìn) ----
// Tab Claude tự mở nằm ở nền: giả lập trang đang được focus để ô nhập nhận con trỏ
async function focusEmu(tabId) {
  if (focusOn.has(tabId)) return;
  try { await cdp(tabId, 'Emulation.setFocusEmulationEnabled', { enabled: true }); focusOn.add(tabId); } catch (e) { /* không hỗ trợ */ }
}

function mouse(tabId, type, x, y, extra) { return cdp(tabId, 'Input.dispatchMouseEvent', { type, x, y, ...(extra || {}) }); }

async function mouseClick(tabId, x, y) {
  await focusEmu(tabId);
  // Nghỉ giữa các bước như chuột thật: nhiều trang (React, base-ui) vẽ lại khi rê chuột tới
  await mouse(tabId, 'mouseMoved', x, y, { button: 'none', buttons: 0 });
  await sleep(120);
  await mouse(tabId, 'mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 });
  await sleep(60);
  await mouse(tabId, 'mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 1 });
}

const KEYS = {
  enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  tab: { key: 'Tab', code: 'Tab', vk: 9 },
  escape: { key: 'Escape', code: 'Escape', vk: 27 },
  backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
  delete: { key: 'Delete', code: 'Delete', vk: 46 },
  space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
  arrowup: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  arrowdown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  arrowleft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  arrowright: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  pageup: { key: 'PageUp', code: 'PageUp', vk: 33 },
  pagedown: { key: 'PageDown', code: 'PageDown', vk: 34 },
  home: { key: 'Home', code: 'Home', vk: 36 },
  end: { key: 'End', code: 'End', vk: 35 },
};
const KEY_ALIAS = { esc: 'escape', del: 'delete', return: 'enter', up: 'arrowup', down: 'arrowdown', left: 'arrowleft', right: 'arrowright' };
const KEY_NAMES = 'Enter, Tab, Escape, Backspace, Delete, Space, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, PageUp, PageDown, Home, End';

async function pressKey(tabId, k) {
  const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk };
  const down = k.text ? { ...base, type: 'keyDown', text: k.text, unmodifiedText: k.text } : { ...base, type: 'rawKeyDown' };
  await cdp(tabId, 'Input.dispatchKeyEvent', down);
  await cdp(tabId, 'Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
}

function clampInt(v, lo, hi, def) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;
}

// ---- Thư viện dùng chung chạy trong trang ----
const pageLib = () => {
  const SEL = 'a,button,input,select,textarea,label,summary,'
    + '[role=button],[role=link],[role=switch],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=option],[role=treeitem],[role=combobox],'
    + '[onclick],[tabindex]:not([tabindex="-1"]),[contenteditable]:not([contenteditable="false"]),tr';
  const NARROW = 'a,button,input,select,textarea,label,summary,'
    + '[role=button],[role=link],[role=switch],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=option],[role=treeitem],[role=combobox],[onclick]';
  // Nút có vẻ làm thay đổi dữ liệu / tiêu tiền: người dùng tự bấm các nút này
  const BAD = new RegExp([
    'x[oó][aá]', 'delete', 'remove', 'trash', 'l[uư]u', 'save', 'upload', 't[aả]i l[eê]n', 'rename', 'đ[oổ]i t[eê]n', 'move', 'di chuy[eể]n',
    'copy', 'edit', 's[uử]a', 'permission', 'chmod', 'compress', 'extract', 'create', 'new file', 'new folder', 'submit', 'g[uử]i',
    'thanh to[aá]n', 'pay', 'restore', 'empty', 'logout', 'log out', 'sign out', 'đ[aă]ng xu[aấ]t', 'reset',
    '\\bmua\\b', 'purchase', '\\bbuy', 'checkout', 'check out', 'đ[aặ]t h[aà]ng', 'place order', 'subscribe',
    'x[aá]c nh[aậ]n v[aà] thanh to[aá]n', 'confirm payment', 'pay now', 'n[aâ]ng c[aấ]p ngay',
  ].join('|'), 'i');
  const SECRET = /card|thẻ|cvc|cvv|security code|mã bảo mật|(^|[^a-z])otp([^a-z]|$)|one-time|mã xác nhận|(^|[^a-z])pin([^a-z]|$)/i;
  const FRAME = /^(IFRAME|FRAME|OBJECT|EMBED)$/;

  const clean = (s) => String(s == null ? '' : s).trim().replace(/\s+/g, ' ');
  const get = (i) => (/^\d+$/.test(String(i)) ? document.querySelector('[data-claude-i="' + i + '"]') : null);
  const missing = (i) => 'Không thấy phần tử ' + i + ' (chạy lại links)';
  const secret = (e) => {
    if (!e || e.nodeType !== 1) return false;
    if (String(e.type || '').toLowerCase() === 'password') return true;
    if (/(^|\s)cc-/i.test(e.getAttribute('autocomplete') || '')) return true;
    const s = [e.getAttribute('name'), e.id, e.getAttribute('aria-label'), e.getAttribute('placeholder')].filter(Boolean).join(' ');
    return SECRET.test(s.normalize('NFC'));
  };
  const val = (e) => (secret(e) ? '***' : e.value);
  const labelsText = (e) => (e.labels && e.labels.length ? [...e.labels].map((l) => l.innerText).join(' ') : '');
  const labelledby = (e) => (e.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean)
    .map((id) => { const n = document.getElementById(id); return n ? n.innerText || n.textContent : ''; }).join(' ');
  const editable = (e) => !!e && e.nodeType === 1 && (e.isContentEditable || e.tagName === 'TEXTAREA'
    || (e.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|reset|image|file|hidden|range|color)$/i.test(e.type)));
  const btnInput = (e) => e.tagName === 'INPUT' && /^(button|submit|reset|image)$/i.test(e.type);

  // Nhãn hiển thị trong links / kết quả
  const name = (e) => {
    const inner = /^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName) ? '' : e.innerText;
    let v = '';
    if (btnInput(e) || e.tagName === 'BUTTON' || e.tagName === 'OPTION') v = e.value;
    else if (e.tagName === 'INPUT' || e.tagName === 'TEXTAREA') v = /^(checkbox|radio)$/i.test(e.type) ? '' : val(e);
    return clean(inner || e.getAttribute('aria-label') || labelledby(e) || labelsText(e) || e.title || e.getAttribute('placeholder') || v).slice(0, 90);
  };
  const kind = (e) => {
    const r = e.getAttribute('role');
    if (e.tagName === 'INPUT') return 'INPUT:' + (e.type || 'text');
    if (r) return e.tagName + ':' + r;
    if (e.tagName === 'BUTTON' && e.type === 'submit' && e.form) return 'BUTTON:submit';
    return e.tagName;
  };
  const desc = (e) => (e ? kind(e) + ' "' + name(e) + '"' : '(không có phần tử)');
  const state = (e) => {
    const out = [];
    const t = String(e.type || '').toLowerCase();
    if (e.tagName === 'INPUT' && (t === 'checkbox' || t === 'radio')) out.push(e.checked ? 'checked' : 'unchecked');
    if (e.tagName === 'SELECT') {
      const o = e.selectedOptions && e.selectedOptions[0];
      out.push('đang chọn: ' + (o ? clean(o.text).slice(0, 50) + (o.value !== o.text ? ' (value=' + String(o.value).slice(0, 40) + ')' : '') : '(trống)'));
    }
    if (editable(e) && !e.isContentEditable && e.value) out.push('value="' + String(val(e)).slice(0, 40) + '"');
    if (e.isContentEditable && !/^(INPUT|TEXTAREA)$/.test(e.tagName)) out.push('editable');
    for (const k of ['aria-checked', 'aria-pressed', 'aria-selected', 'aria-expanded']) {
      const v = e.getAttribute(k);
      if (v !== null) out.push(k + '=' + v);
    }
    if (e.disabled || e.getAttribute('aria-disabled') === 'true') out.push('disabled');
    return out.join(', ');
  };
  const visible = (e) => [...e.getClientRects()].some((r) => r.width > 0 && r.height > 0) && getComputedStyle(e).visibility !== 'hidden';
  // Tâm phần tử (CSS px), lấy hình chữ nhật lớn nhất, cắt theo khung nhìn
  const center = (e) => {
    let best = null; let area = -1;
    for (const r of e.getClientRects()) { const s = r.width * r.height; if (s > area) { area = s; best = r; } }
    if (!best) return null;
    const x1 = Math.max(best.left, 0); const x2 = Math.min(best.right, innerWidth);
    const y1 = Math.max(best.top, 0); const y2 = Math.min(best.bottom, innerHeight);
    if (x2 > x1 && y2 > y1) return { x: (x1 + x2) / 2, y: (y1 + y2) / 2, inView: true };
    return { x: (best.left + best.right) / 2, y: (best.top + best.bottom) / 2, inView: false };
  };
  const at = (c) => '@' + Math.round(c.x * devicePixelRatio) + ',' + Math.round(c.y * devicePixelRatio);
  // Phần tử tại điểm; đi vào iframe cùng trang. iframe khác trang giữ nguyên thẻ IFRAME (sẽ bị chặn).
  const hit = (x, y) => {
    let h = document.elementFromPoint(x, y);
    while (h && /^(IFRAME|FRAME)$/.test(h.tagName)) {
      let d = null;
      try { d = h.contentDocument; } catch (err) { d = null; }
      if (!d) break;
      const r = h.getBoundingClientRect();
      x -= r.left + h.clientLeft; y -= r.top + h.clientTop;
      const n = d.elementFromPoint(x, y);
      if (!n) break;
      h = n;
    }
    return h;
  };
  // Leo lên nút/link/role gần nhất
  const climb = (h) => (h ? h.closest(NARROW) || h.closest(SEL) || h : null);
  const blockText = (e) => [
    /^(TR|SELECT|TEXTAREA|INPUT)$/.test(e.tagName) ? '' : e.innerText, e.title, e.getAttribute('aria-label'), labelledby(e), labelsText(e),
    (btnInput(e) || e.tagName === 'BUTTON') && !secret(e) ? e.value : '', e.id,
  ].filter(Boolean).join(' ').trim().normalize('NFC');
  const blocked = (e) => {
    if (!e || e.nodeType !== 1) return '';
    if (FRAME.test(e.tagName)) return 'BỊ CHẶN: điểm bấm nằm trong khung nhúng khác trang (iframe), không kiểm tra được nút bên trong';
    const s = blockText(e);
    // Công tắc / ô tích / nút chọn chỉ đổi lựa chọn, gạt lại được: chỉ chặn khi nhãn có ý xoá / đăng xuất
    const role = (e.getAttribute('role') || '').toLowerCase();
    if (/^(switch|checkbox|radio|tab|option|menuitemcheckbox|menuitemradio)$/.test(role) || (e.tagName === 'INPUT' && /^(checkbox|radio)$/i.test(e.type))) {
      return /x[oó][aá]|delete|remove|trash|logout|log out|sign out|đ[aă]ng xu[aấ]t/i.test(s) ? 'BỊ CHẶN (có thể thay đổi dữ liệu): ' + (clean(s).slice(0, 90) || kind(e)) : '';
    }
    if (BAD.test(s) || (e.type === 'submit' && e.form) || (e.tagName === 'INPUT' && e.type === 'image' && e.form)) {
      return 'BỊ CHẶN (có thể thay đổi dữ liệu): ' + (clean(s).slice(0, 90) || kind(e));
    }
    return '';
  };
  const active = () => {
    let a = document.activeElement;
    for (;;) {
      if (a && a.shadowRoot && a.shadowRoot.activeElement) { a = a.shadowRoot.activeElement; continue; }
      if (a && /^(IFRAME|FRAME)$/.test(a.tagName)) {
        let d = null;
        try { d = a.contentDocument; } catch (err) { d = null; }
        if (d && d.activeElement && d.activeElement !== d.body) { a = d.activeElement; continue; }
      }
      return a;
    }
  };
  const scrollable = (e) => {
    const s = getComputedStyle(e);
    return (/(auto|scroll|overlay)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 2)
      || (/(auto|scroll|overlay)/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 2);
  };
  const boxName = (e) => (e === document.scrollingElement ? 'trang' : e.tagName.toLowerCase() + (e.id ? '#' + CSS.escape(e.id) : '')
    + [...e.classList].slice(0, 2).map((k) => '.' + CSS.escape(k)).join(''));
  const scrollInfo = (e) => ({ box: boxName(e), left: Math.round(e.scrollLeft), top: Math.round(e.scrollTop),
    maxLeft: e.scrollWidth - e.clientWidth, maxTop: e.scrollHeight - e.clientHeight });
  const toCenter = (e) => e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  return { SEL, BAD, clean, get, missing, secret, val, editable, name, kind, desc, state, visible, center, at, hit, climb, blocked, active,
    scrollable, scrollInfo, boxName, toCenter };
};

// ---- Các hàm chạy trong trang (tham số đầu là L) ----
const inPage = {
  // off: vị trí ký tự bắt đầu, để đọc tiếp trang dài theo từng đoạn 20.000 ký tự (dòng đầu ghi tổng độ dài)
  text: (L, s, off) => {
    const e = document.querySelector(s);
    if (!e) return 'Không thấy ' + s;
    const all = e.innerText, o = Math.max(0, Number(off) || 0);
    return (o || all.length > 20000 ? '[ký tự ' + o + '-' + Math.min(all.length, o + 20000) + ' / ' + all.length + ']\n' : '') + all.slice(o, o + 20000);
  },
  links: (L) => {
    document.querySelectorAll('[data-claude-i]').forEach((e) => e.removeAttribute('data-claude-i'));
    let i = 0;
    return [...document.querySelectorAll(L.SEL)].filter(L.visible).slice(0, 400).map((e) => {
      e.setAttribute('data-claude-i', i);
      const c = L.center(e);
      const st = L.state(e);
      return [i++, L.kind(e), L.name(e), ...(st ? [st] : []), L.at(c) + (c.inView ? '' : ' (ngoài khung nhìn)')].join(' | ');
    }).join('\n') || '(không thấy phần tử nào bấm được)';
  },
  // Chuẩn bị bấm/rê chuột: cuộn tới giữa, lấy tâm, kiểm tra chặn (mode 'click'), báo nếu bị che
  prep: (L, i, mode) => {
    const e = L.get(i);
    if (!e) return { err: L.missing(i) };
    if (mode === 'click' && e.tagName === 'SELECT') return { err: 'Phần tử ' + i + ' là ô <select>: dùng lệnh select ' + i + ' <giá trị>' };
    L.toCenter(e);
    const c = L.center(e);
    if (!c || !L.visible(e)) return { err: 'Phần tử ' + i + ' không hiển thị' };
    if (!c.inView) return { err: 'Phần tử ' + i + ' nằm ngoài khung nhìn, không cuộn tới được' };
    const h = L.hit(c.x, c.y);
    const inside = !!h && (h === e || e.contains(h));
    if (mode === 'click') {
      const why = L.blocked(e) || L.blocked(L.climb(h));
      if (why) return { err: why };
    }
    return { x: c.x, y: c.y, at: L.at(c), label: L.desc(e), covered: inside ? '' : L.desc(h && L.climb(h)) };
  },
  // Phần tử tại điểm ảnh chụp (pixel ảnh = CSS px × devicePixelRatio)
  point: (L, px, py, mode) => {
    const x = px / devicePixelRatio; const y = py / devicePixelRatio;
    if (!(x >= 0 && y >= 0 && x < innerWidth && y < innerHeight)) {
      return { err: 'Điểm ' + px + ',' + py + ' nằm ngoài khung nhìn (ảnh chụp ' + Math.round(innerWidth * devicePixelRatio) + 'x' + Math.round(innerHeight * devicePixelRatio) + ')' };
    }
    const t = L.climb(L.hit(x, y));
    if (mode === 'click') {
      if (t && t.tagName === 'SELECT') return { err: 'Điểm này là ô <select>: chạy links rồi dùng lệnh select <i> <giá trị>' };
      const why = L.blocked(t);
      if (why) return { err: why };
    }
    return { x, y, label: L.desc(t) };
  },
  // Ô sẽ gõ chữ: input/textarea/contenteditable (hoặc ô nằm bên trong phần tử i)
  field: (L, i) => {
    document.querySelectorAll('[data-claude-t]').forEach((e) => e.removeAttribute('data-claude-t'));
    let e = L.get(i);
    if (!e) return { err: L.missing(i) };
    if (e.tagName === 'LABEL' && e.control) e = e.control;
    if (!L.editable(e)) {
      const d = [...e.querySelectorAll('input,textarea,[contenteditable]')].find((n) => L.editable(n) && L.visible(n));
      if (!d) return { err: 'Phần tử ' + i + ' không phải ô nhập chữ' };
      e = d;
    }
    if (L.secret(e)) return { err: 'BỊ CHẶN: ô mật khẩu / thẻ / mã bảo mật / OTP — người dùng tự nhập' };
    if (e.disabled || e.readOnly) return { err: 'Ô ' + i + ' đang bị khoá (disabled/readonly)' };
    e.setAttribute('data-claude-t', '1');
    L.toCenter(e);
    const c = L.center(e);
    if (!c || !c.inView) return { err: 'Ô ' + i + ' không hiển thị trong khung nhìn' };
    const h = L.hit(c.x, c.y);
    const inside = !!h && (h === e || e.contains(h));
    // Tâm ô bị phần tử khác che: không bấm chuột (tránh bấm nhầm), chỉ focus
    return { x: c.x, y: c.y, label: L.desc(e), covered: inside ? '' : L.desc(h && L.climb(h)) };
  },
  // Sau khi bấm: bảo đảm con trỏ ở đúng ô, kiểm tra lại ô đang focus; clear = chọn hết nội dung
  focusField: (L, clear) => {
    const e = document.querySelector('[data-claude-t]');
    if (!e) return { err: 'Ô đã biến mất (chạy lại links)' };
    let a = L.active();
    if (!(a === e || e.contains(a))) { e.focus(); a = L.active(); }
    if (!(a === e || e.contains(a))) return { err: 'Không đặt được con trỏ vào ô' };
    if (L.secret(a) || L.secret(e)) return { err: 'BỊ CHẶN: ô mật khẩu / thẻ / mã bảo mật / OTP — người dùng tự nhập' };
    const isText = /^(INPUT|TEXTAREA)$/.test(e.tagName);
    const empty = isText ? !e.value : !e.textContent;
    if (clear && !empty) {
      if (isText) { try { e.select(); } catch (err) { /* bỏ qua */ } } else {
        const r = document.createRange(); r.selectNodeContents(e);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      }
    }
    return { empty };
  },
  // Nếu Backspace không xoá được (ô email/number…), xoá bằng setter gốc + sự kiện input
  clearRest: (L) => {
    const e = document.querySelector('[data-claude-t]');
    if (!e || !/^(INPUT|TEXTAREA)$/.test(e.tagName) || !e.value) return;
    const proto = e.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, '');
    e.dispatchEvent(new Event('input', { bubbles: true }));
  },
  fieldValue: (L) => {
    const e = document.querySelector('[data-claude-t]');
    if (!e) return '';
    return L.clean(/^(INPUT|TEXTAREA)$/.test(e.tagName) ? L.val(e) : e.innerText).slice(0, 90);
  },
  // Kiểm tra trước khi nhấn phím, dựa vào phần tử đang focus
  keyCheck: (L, key) => {
    const a = L.active();
    if (!a || a === document.body || a === document.documentElement) return '';
    const risky = key === 'Enter' || key === ' ' || key === 'Backspace' || key === 'Delete';
    if (/^(IFRAME|FRAME|OBJECT|EMBED)$/.test(a.tagName)) return risky ? 'BỊ CHẶN: con trỏ đang ở khung nhúng khác trang (iframe), không kiểm tra được' : '';
    const field = L.editable(a);
    if (key === 'Enter') {
      if (field && (a.tagName === 'TEXTAREA' || a.isContentEditable)) return 'BỊ CHẶN: Enter trong ô soạn thảo có thể gửi nội dung đi';
      if (field && a.form) return 'BỊ CHẶN: Enter trong ô của biểu mẫu sẽ gửi biểu mẫu';
      if (field) return '';
      if (a.tagName === 'INPUT' && a.form && /^(checkbox|radio)$/i.test(a.type)) return 'BỊ CHẶN: Enter trong biểu mẫu sẽ gửi biểu mẫu';
      return L.blocked(L.climb(a));
    }
    if (key === ' ') return field ? '' : L.blocked(L.climb(a));
    if (key === 'Backspace' || key === 'Delete') return field ? '' : 'BỊ CHẶN: phím ' + key + ' ngoài ô nhập chữ có thể xoá dữ liệu';
    return '';
  },
  pick: (L, i, want) => {
    let e = L.get(i);
    if (!e) return L.missing(i);
    if (e.tagName === 'LABEL' && e.control) e = e.control;
    if (e.tagName !== 'SELECT') e = e.querySelector('select') || e;
    if (e.tagName !== 'SELECT') return 'Phần tử ' + i + ' không phải ô <select> (danh sách tự làm: dùng click để mở rồi click mục cần chọn)';
    if (e.disabled) return 'Ô ' + i + ' đang bị khoá (disabled)';
    if (/submit/i.test(e.getAttribute('onchange') || '')) return 'BỊ CHẶN: ô này tự gửi biểu mẫu khi đổi lựa chọn';
    const w = L.clean(want); const lw = w.toLowerCase();
    const opts = [...e.options];
    const o = opts.find((x) => x.value === want) || opts.find((x) => x.value === w) || opts.find((x) => L.clean(x.text) === w)
      || opts.find((x) => L.clean(x.text).toLowerCase() === lw) || (lw ? opts.find((x) => L.clean(x.text).toLowerCase().includes(lw)) : null);
    if (!o) return 'Không có lựa chọn "' + w + '". Các lựa chọn: ' + opts.slice(0, 40).map((x) => L.clean(x.text)).join(' / ');
    if (o.disabled) return 'Lựa chọn "' + L.clean(o.text) + '" đang bị khoá';
    const s = (L.clean(o.text) + ' ' + o.value).normalize('NFC');
    if (L.BAD.test(s)) return 'BỊ CHẶN (có thể thay đổi dữ liệu): ' + s.slice(0, 90);
    L.toCenter(e);
    e.focus();
    e.selectedIndex = o.index;
    e.dispatchEvent(new Event('input', { bubbles: true }));
    e.dispatchEvent(new Event('change', { bubbles: true }));
    return 'Đã chọn: ' + L.clean(o.text).slice(0, 90) + (o.value !== o.text ? ' (value=' + String(o.value).slice(0, 40) + ')' : '');
  },
  scroll: (L, dx, dy, s) => {
    let e;
    if (/^\d+$/.test(s)) {
      const x = L.get(s);
      if (!x) return L.missing(s);
      e = x;
      while (e && e !== document.documentElement && !L.scrollable(e)) e = e.parentElement;
      if (!e || e === document.documentElement || e === document.body) e = document.scrollingElement;
    } else e = s ? document.querySelector(s) : document.scrollingElement;
    if (!e) return 'Không thấy ' + s;
    e.scrollBy(dx, dy);
    return L.scrollInfo(e);
  },
  scrollTo: (L, i) => {
    const e = L.get(i);
    if (!e) return L.missing(i);
    L.toCenter(e);
    const c = L.center(e);
    return 'Đã cuộn tới: ' + L.desc(e) + (c ? ' ' + L.at(c) + (c.inView ? '' : ' (vẫn ngoài khung nhìn)') : '');
  },
  // Hộp cuộn tại điểm (sau khi lăn chuột)
  boxAt: (L, x, y) => {
    let e = L.hit(x, y);
    while (e && e !== document.documentElement && !L.scrollable(e)) e = e.parentElement;
    if (!e || e === document.documentElement || e === document.body) e = document.scrollingElement;
    return L.scrollInfo(e);
  },
  has: (L, s) => {
    let e;
    try { e = document.querySelector(s); } catch (err) { return 'bad'; }
    return e ? (L.visible(e) ? 'yes' : 'hidden') : 'no';
  },
  size: () => ({ innerWidth, innerHeight, devicePixelRatio, scrollX: Math.round(scrollX), scrollY: Math.round(scrollY), host: location.host }),
  boxes: (L) => [...document.querySelectorAll('*')].filter(L.scrollable).slice(0, 40).map(L.boxName),
};

async function handle(job) {
  const t = await getTabs();
  if (job.cmd === 'tabs') {
    const out = [];
    for (const id of Object.keys(t)) {
      const u = await currentUrl(Number(id));
      out.push({ tab: Number(id), host: u.host || u.href, free: !!t[id].free, own: !!t[id].own, allowed: allowed(t[id], u) });
    }
    return out;
  }
  if (job.cmd === 'open') {
    if (!(await isAuto())) throw new Error('Chưa bật "Cho Claude tự kết nối" trong extension');
    return { tab: await connectBlank(null, true) };
  }
  if (job.cmd === 'selfreload') {
    // Đóng các tab Claude tự mở trước (sau khi tải lại mọi tab đều bị ngắt), rồi mới tải lại
    const n = await closeOwnTabs();
    setTimeout(() => chrome.runtime.reload(), 300);
    return 'Đã đóng ' + n + ' tab Claude tự mở. Đang tải lại extension';
  }
  const tabId = Number(job.tab);
  if (!t[tabId]) throw new Error('Tab chưa được kết nối');
  if (job.cmd === 'off') {
    const own = !!t[tabId].own;
    await disconnect(tabId);
    if (own) { await chrome.tabs.remove(tabId); await ownDel(tabId); }
    return own ? 'Đã ngắt và đóng tab Claude tự mở' : 'Đã ngắt, tab của người dùng vẫn mở';
  }
  const here = await currentUrl(tabId);
  // Tab tự do đang ở trang trống hoặc trang lỗi vẫn được goto để sang trang khác;
  // back/forward được phép từ bất kỳ trang nào nhưng trang đích vẫn phải được kết nối.
  const nav = job.cmd === 'back' || job.cmd === 'forward';
  if (!allowed(t[tabId], here) && !(t[tabId].free && job.cmd === 'goto') && !nav) throw new Error('Tab đang ở trang chưa kết nối: ' + (here.host || here.href));
  const a = (job.args || []).map((x) => (x == null ? '' : String(x)));
  while (a.length < 4) a.push('');
  switch (job.cmd) {
    case 'shot': {
      // Tab nền đôi khi chưa vẽ khung hình mới: chờ tối đa 5 giây, rồi thử lại một lần
      for (let k = 0; k < 2; k++) {
        let timer;
        const late = new Promise((ok) => { timer = setTimeout(() => ok(null), 5000); });
        const r = await Promise.race([cdp(tabId, 'Page.captureScreenshot', { format: 'png' }), late]);
        clearTimeout(timer);
        if (r) return { png: r.data };
      }
      throw new Error('Không chụp được màn hình (trang chưa vẽ xong), thử lại sau');
    }
    case 'text': return run(tabId, inPage.text, a[0] || 'body', Number(a[1]) || 0);
    case 'links': return run(tabId, inPage.links);
    case 'size': return run(tabId, inPage.size);
    case 'boxes': return run(tabId, inPage.boxes);
    case 'click': {
      // Lần 1 cuộn phần tử vào giữa; chờ trang ổn định (ảnh tải, bố cục dịch chuyển) rồi đo lại toạ độ
      let p = await run(tabId, inPage.prep, a[0].trim(), 'click');
      if (p.err) return p.err;
      await sleep(300);
      p = await run(tabId, inPage.prep, a[0].trim(), 'click');
      if (p.err) return p.err;
      await mouseClick(tabId, p.x, p.y);
      return 'Đã bấm: ' + p.label + ' ' + p.at + (p.covered ? ' (lưu ý: tâm phần tử bị che, cú bấm rơi vào ' + p.covered + ')' : '');
    }
    case 'clickxy': {
      const px = Number(a[0]); const py = Number(a[1]);
      if (!Number.isFinite(px) || !Number.isFinite(py)) throw new Error('x, y phải là số');
      const p = await run(tabId, inPage.point, px, py, 'click');
      if (p.err) return p.err;
      await mouseClick(tabId, p.x, p.y);
      return 'Đã bấm tại ' + Math.round(px) + ',' + Math.round(py) + ': ' + p.label;
    }
    case 'hover': {
      const p = await run(tabId, inPage.prep, a[0].trim(), 'hover');
      if (p.err) return p.err;
      await mouse(tabId, 'mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
      return 'Đã rê chuột tới: ' + p.label + ' ' + p.at + (p.covered ? ' (lưu ý: tâm phần tử bị che bởi ' + p.covered + ')' : '');
    }
    case 'type': {
      const text = a[1] || '';
      const clear = a[2] === 'clear';
      const f = await run(tabId, inPage.field, a[0].trim());
      if (f.err) return f.err;
      await focusEmu(tabId);
      if (!f.covered) await mouseClick(tabId, f.x, f.y);
      await guard(tabId);
      const g = await run(tabId, inPage.focusField, clear);
      if (g.err) return g.err;
      if (clear && !g.empty) {
        await pressKey(tabId, KEYS.backspace);
        await run(tabId, inPage.clearRest);
      }
      if (text) await cdp(tabId, 'Input.insertText', { text });
      const v = await run(tabId, inPage.fieldValue);
      return (text ? 'Đã gõ ' + text.length + ' ký tự' : 'Đã xoá nội dung') + ' vào: ' + f.label
        + (f.covered ? ' (ô bị ' + f.covered + ' che nên chỉ focus, không bấm chuột)' : '') + ' | nội dung ô: "' + v + '"';
    }
    case 'key': {
      const name = String(a[0] || '').trim().toLowerCase();
      const k = KEYS[KEY_ALIAS[name] || name];
      if (!k) throw new Error('Phím không hỗ trợ: ' + a[0] + '. Dùng: ' + KEY_NAMES);
      const n = clampInt(a[1] || 1, 1, 50, 1);
      await focusEmu(tabId);
      for (let j = 0; j < n; j++) {
        if (j) await guard(tabId);
        const why = await run(tabId, inPage.keyCheck, k.key);
        if (why) return (j ? 'Đã nhấn ' + j + ' lần rồi dừng. ' : '') + why;
        await pressKey(tabId, k);
      }
      return 'Đã nhấn ' + (k.key === ' ' ? 'Space' : k.key) + ' × ' + n;
    }
    case 'select': return run(tabId, inPage.pick, a[0].trim(), a[1] || '');
    case 'scroll': return run(tabId, inPage.scroll, Number(a[0]) || 0, Number(a[1]) || 0, (a[2] || '').trim());
    case 'scrollto': return run(tabId, inPage.scrollTo, a[0].trim());
    case 'wheel': {
      const px = Number(a[0]); const py = Number(a[1]);
      if (!Number.isFinite(px) || !Number.isFinite(py)) throw new Error('x, y phải là số');
      const p = await run(tabId, inPage.point, px, py, 'wheel');
      if (p.err) return p.err;
      const dy = Number(a[2]) || 0; const dx = Number(a[3]) || 0;
      await mouse(tabId, 'mouseWheel', p.x, p.y, { deltaX: dx, deltaY: dy });
      await sleep(150);
      return { at: p.label, ...(await run(tabId, inPage.boxAt, p.x, p.y)) };
    }
    case 'goto': {
      const u = new URL(a[0], /^https?:$/.test(here.protocol) ? here : undefined);
      if (!allowed(t[tabId], u)) throw new Error('Trang chưa được kết nối: ' + u.host);
      await cdp(tabId, 'Page.navigate', { url: u.href });
      return 'Đã mở ' + u.host;
    }
    case 'back':
    case 'forward': {
      const h = await cdp(tabId, 'Page.getNavigationHistory');
      const en = h.entries[h.currentIndex + (job.cmd === 'back' ? -1 : 1)];
      if (!en) return job.cmd === 'back' ? 'Không có trang trước' : 'Không có trang sau';
      let u;
      try { u = new URL(en.url); } catch (e) { throw new Error('Trang chưa được kết nối'); }
      if (!allowed(t[tabId], u)) throw new Error('Trang chưa được kết nối: ' + (u.host || u.protocol));
      await cdp(tabId, 'Page.navigateToHistoryEntry', { entryId: en.id });
      return (job.cmd === 'back' ? 'Đã lùi về ' : 'Đã tiến tới ') + u.host;
    }
    case 'reload':
      await cdp(tabId, 'Page.reload', {});
      return 'Đã tải lại ' + here.host;
    case 'wait': {
      const ms = clampInt(a[0], 0, 10000, 0);
      await sleep(ms);
      return 'Đã chờ ' + ms + ' ms';
    }
    case 'waitfor': {
      const sel = (a[0] || '').trim();
      if (!sel) throw new Error('Thiếu selector');
      const ms = clampInt(a[1] || 5000, 0, 10000, 5000);
      const t0 = Date.now();
      let last = 'no'; let lastErr = '';
      for (;;) {
        await guard(tabId);
        try { last = await run(tabId, inPage.has, sel); } catch (e) { last = 'no'; lastErr = String((e && e.message) || e); /* trang đang tải */ }
        if (last === 'bad') throw new Error('Selector không hợp lệ: ' + sel);
        if (last === 'yes') return 'Có: ' + sel + ' (sau ' + (Date.now() - t0) + ' ms)';
        if (Date.now() - t0 >= ms) break;
        await sleep(200);
      }
      return 'Không: ' + sel + ' chưa xuất hiện sau ' + ms + ' ms' + (last === 'hidden' ? ' (có trong trang nhưng đang ẩn)' : '') + (lastErr ? ' [lỗi: ' + lastErr.slice(0, 200) + ']' : '');
    }
    default: throw new Error('Lệnh không hợp lệ');
  }
}

// Định danh hồ sơ Chrome: mã riêng (lưu storage.local, mỗi hồ sơ một mã) + email tài khoản đăng nhập Chrome
// (nếu có). Gửi kèm mỗi lần nhận lệnh để máy chủ chuyển lệnh đúng hồ sơ khi nhiều hồ sơ cùng cài extension.
async function profileInfo() {
  let { instId } = await chrome.storage.local.get('instId');
  if (!instId) { instId = crypto.randomUUID().slice(0, 8); await chrome.storage.local.set({ instId }); }
  let email = '';
  try { email = (await chrome.identity.getProfileUserInfo({ accountStatus: 'ANY' })).email || ''; } catch (e) { /* không có quyền */ }
  return { id: instId, email, tabs: Object.keys(await getTabs()).map(Number) };
}

async function poll() {
  if (polling) return;
  polling = true;
  try {
    while (Object.keys(await getTabs()).length || await isAuto()) {
      try {
        const { token } = await (await fetch(chrome.runtime.getURL('token.json'))).json();
        const headers = { 'X-Token': token, 'Content-Type': 'application/json' };
        const res = await fetch(BRIDGE + '/poll', { method: 'POST', headers, body: JSON.stringify(await profileInfo()) });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        bridgeOk = true;
        const job = await res.json();
        if (!job.id) continue;
        let out;
        // Một lệnh treo (trang không vẽ, CDP không trả lời) không được giữ cả vòng nhận lệnh
        let timer;
        const limit = new Promise((_, no) => { timer = setTimeout(() => no(new Error('Lệnh ' + job.cmd + ' quá 13 giây, đã bỏ qua')), 13000); });
        try { out = { result: await Promise.race([handle(job), limit]) }; } catch (e) { out = { error: String((e && e.message) || e) }; }
        clearTimeout(timer);
        await fetch(BRIDGE + '/result', { method: 'POST', headers, body: JSON.stringify({ id: job.id, ...out }) });
      } catch (e) {
        bridgeOk = false;
        await new Promise((ok) => setTimeout(ok, 3000));
      }
    }
  } finally {
    polling = false;
  }
}
poll();

// Đánh thức lại sau khi Chrome cho extension ngủ
chrome.alarms.create('poll', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => poll());
// Chrome mới mở lại: số tab cũ không còn nghĩa, chỉ xoá danh sách, không đóng gì
chrome.runtime.onStartup.addListener(async () => { await chrome.storage.local.set({ ownTabs: [] }); poll(); });
// Extension vừa cài / tải lại (kể cả người dùng bấm tải lại tay): đóng các tab Claude tự mở còn sót
chrome.runtime.onInstalled.addListener(async () => { await closeOwnTabs(); poll(); });
