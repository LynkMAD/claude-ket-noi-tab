// Cầu nối giữa Claude và extension. Chỉ nghe 127.0.0.1, bắt buộc khoá ngẫu nhiên trong extension/token.json.
//   node bridge.js serve
//   node bridge.js help                                  (in danh sách lệnh, không gọi máy chủ)
//   node bridge.js <hoso|tabs|open|selfreload>           (không cần tab)
//   thêm --ho-so <id|một phần email> để chọn hồ sơ Chrome khi nhiều hồ sơ cùng cài extension (hoặc BRIDGE_HOSO=...)
//   node bridge.js <lệnh> <tab> [tham số...]             lệnh: off goto shot text boxes size links click clickxy hover
//                                                        scrollto type key select scroll wheel back forward reload wait waitfor
//   (shot: tham số = file .png; toạ độ x,y theo pixel ảnh chụp; wait/waitfor tối đa 10000 ms vì máy chủ cắt sau 15 s)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = 9444;
const TOKEN_FILE = path.join(__dirname, 'extension', 'token.json');

function token() { return JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')).token; }

function serve() {
  if (!fs.existsSync(TOKEN_FILE)) fs.writeFileSync(TOKEN_FILE, JSON.stringify({ token: crypto.randomBytes(32).toString('hex') }));
  const key = Buffer.from(token());
  const queue = [];
  const waiting = new Map();   // id -> phản hồi cho lệnh đang chờ
  // Mỗi hồ sơ Chrome cài extension là một "nơi nhận" (id riêng). Bản extension cũ không gửi id -> gộp chung 'cu'.
  const pollers = new Map();   // id hồ sơ -> yêu cầu /poll đang treo
  const profs = new Map();     // id hồ sơ -> { id, email, tabs, seen }

  const send = (res, code, obj) => { if (!res.writableEnded) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); } };
  const alive = () => { const now = Date.now(); for (const [k, p] of profs) if (now - p.seen > 60000 && !pollers.has(k)) profs.delete(k); return [...profs.values()]; };
  // Chọn hồ sơ cho lệnh: theo tab (tab thuộc hồ sơ nào), rồi theo --ho-so (khớp id hoặc một phần email),
  // còn lại: nếu chỉ có 1 hồ sơ thì dùng nó, không thì hồ sơ nào nhận trước (như cũ).
  const target = (j) => {
    const list = alive();
    if (j.profile) {
      const q = String(j.profile).toLowerCase();
      const hit = list.filter((p) => p.id.toLowerCase() === q || (p.email && p.email.toLowerCase().includes(q)));
      if (hit.length !== 1) return { error: (hit.length ? 'Nhiều hồ sơ khớp "' : 'Không có hồ sơ khớp "') + j.profile + '". Xem: node bridge.js hoso' };
      return { id: hit[0].id };
    }
    if (j.tab !== undefined) { const p = list.find((x) => x.tabs.includes(Number(j.tab))); if (p) return { id: p.id }; }
    return { id: list.length === 1 ? list[0].id : null };
  };
  const flush = () => {
    for (const [pid, p] of pollers) {
      const i = queue.findIndex((job) => job.to === null || job.to === pid);
      if (i < 0) continue;
      const job = queue.splice(i, 1)[0];
      job.got = pid;
      pollers.delete(pid);
      clearTimeout(p.timer);
      send(p.res, 200, job);
    }
  };

  http.createServer((req, res) => {
    const got = Buffer.from(String(req.headers['x-token'] || ''));
    const origin = req.headers.origin || '';
    if (req.headers.host !== '127.0.0.1:' + PORT || got.length !== key.length || !crypto.timingSafeEqual(got, key)
      || (origin && !origin.startsWith('chrome-extension://')) || req.method !== 'POST') { send(res, 403, {}); return; }
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 50e6) req.destroy(); });
    req.on('end', () => {
      let j;
      try { j = JSON.parse(body || '{}'); } catch (e) { send(res, 400, {}); return; }
      if (req.url === '/poll') {
        const pid = String(j.id || 'cu');
        const prev = profs.get(pid);
        // Bản extension cũ không báo tab: giữ các tab đã ghi nhận từ lệnh open
        profs.set(pid, { id: pid, email: j.email || '', tabs: Array.isArray(j.tabs) ? j.tabs.map(Number) : (prev ? prev.tabs : []), seen: Date.now() });
        const old = pollers.get(pid);
        if (old) { clearTimeout(old.timer); send(old.res, 200, {}); }
        const me = { res, timer: setTimeout(() => { if (pollers.get(pid) === me) pollers.delete(pid); send(res, 200, {}); }, 20000) };
        pollers.set(pid, me);
        res.on('close', () => { if (pollers.get(pid) === me) { clearTimeout(me.timer); pollers.delete(pid); } });
        flush();
      } else if (req.url === '/result') {
        const w = waiting.get(j.id);
        if (w) {
          waiting.delete(j.id); clearTimeout(w.timer);
          // Tab vừa mở thuộc hồ sơ đã nhận lệnh open
          if (w.job.cmd === 'open' && j.result && j.result.tab && w.job.got) { const p = profs.get(w.job.got); if (p && !p.tabs.includes(j.result.tab)) p.tabs.push(j.result.tab); }
          if (j.result && w.job.got && typeof j.result === 'object' && !Array.isArray(j.result)) j.result.hoso = w.job.got;
          send(w.res, 200, j);
        }
        send(res, 200, {});
      } else if (req.url === '/cmd') {
        if (j.cmd === 'hoso') { send(res, 200, { result: alive().map((p) => ({ hoso: p.id, email: p.email || '(chưa đăng nhập Chrome)', tabs: p.tabs })) }); return; }
        const t = target(j);
        if (t.error) { send(res, 400, { error: t.error }); return; }
        const job = { id: crypto.randomUUID(), cmd: j.cmd, tab: j.tab, args: j.args, to: t.id };
        const timer = setTimeout(() => {
          waiting.delete(job.id);
          const i = queue.indexOf(job);
          if (i >= 0) queue.splice(i, 1);
          send(res, 504, { error: 'Extension chưa phản hồi (chưa kết nối tab nào?)' });
        }, 15000);
        waiting.set(job.id, { res, timer, job });
        queue.push(job);
        flush();
      } else send(res, 404, {});
    });
  }).listen(PORT, '127.0.0.1', () => console.log('Cầu nối chạy tại 127.0.0.1:' + PORT));
}

// Danh sách lệnh: tab = cần số tab; need = số tham số bắt buộc sau tab; num = vị trí tham số phải là số;
// max = giới hạn ms cho tham số ở vị trí đó.
const KEYS = ['Enter', 'Tab', 'Escape', 'Backspace', 'Delete', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'];
const CMDS = {
  hoso:       { tab: false, use: 'hoso', desc: 'Liệt kê hồ sơ Chrome đang kết nối (id, email, tab)' },
  tabs:       { tab: false, use: 'tabs', desc: 'Liệt kê tab đang kết nối' },
  open:       { tab: false, use: 'open', desc: 'Mở tab riêng mới cho Claude' },
  selfreload: { tab: false, use: 'selfreload', desc: 'Extension tự tải lại' },
  off:      { tab: true, use: 'off <tab>', desc: 'Ngắt kết nối tab' },
  goto:     { tab: true, need: 1, use: 'goto <tab> <url>', desc: 'Mở địa chỉ trong tab' },
  shot:     { tab: true, need: 1, use: 'shot <tab> <file.png>', desc: 'Chụp màn hình ra file PNG' },
  text:     { tab: true, use: 'text <tab> [selector]', desc: 'Lấy chữ của trang (mặc định body)' },
  boxes:    { tab: true, use: 'boxes <tab>', desc: 'Liệt kê khung/vùng trên trang' },
  size:     { tab: true, use: 'size <tab>', desc: 'Kích thước trang / khung nhìn' },
  links:    { tab: true, use: 'links <tab>', desc: 'Danh sách phần tử bấm được: i | TAG | nhãn | trạng thái | @x,y' },
  click:    { tab: true, need: 1, num: [0], use: 'click <tab> <i>', desc: 'Bấm phần tử số i (theo links)' },
  clickxy:  { tab: true, need: 2, num: [0, 1], use: 'clickxy <tab> <x> <y>', desc: 'Bấm tại toạ độ pixel ảnh chụp' },
  hover:    { tab: true, need: 1, num: [0], use: 'hover <tab> <i>', desc: 'Rê chuột lên phần tử i' },
  scrollto: { tab: true, need: 1, num: [0], use: 'scrollto <tab> <i>', desc: 'Cuộn tới phần tử i' },
  type:     { tab: true, need: 2, num: [0], use: 'type <tab> <i> "<chữ>" [clear]', desc: 'Gõ chữ vào ô i (clear = xoá trước)' },
  key:      { tab: true, need: 1, num: [1], use: 'key <tab> <Tên> [số lần]', desc: 'Nhấn phím: ' + KEYS.join(', ') },
  select:   { tab: true, need: 2, num: [0], use: 'select <tab> <i> <giá trị|chữ hiển thị>', desc: 'Chọn mục trong danh sách thả xuống' },
  scroll:   { tab: true, need: 2, num: [0, 1], use: 'scroll <tab> <dx> <dy> [selector|i]', desc: 'Cuộn trang hoặc một vùng' },
  wheel:    { tab: true, need: 3, num: [0, 1, 2, 3], use: 'wheel <tab> <x> <y> <dy> [dx]', desc: 'Lăn chuột tại toạ độ ảnh chụp' },
  back:     { tab: true, use: 'back <tab>', desc: 'Lùi trang' },
  forward:  { tab: true, use: 'forward <tab>', desc: 'Tiến trang' },
  reload:   { tab: true, use: 'reload <tab>', desc: 'Tải lại trang' },
  wait:     { tab: true, need: 1, num: [0], max: { 0: 10000 }, use: 'wait <tab> <ms>', desc: 'Chờ (tối đa 10000 ms)' },
  waitfor:  { tab: true, need: 1, num: [1], max: { 1: 10000 }, use: 'waitfor <tab> <selector> [ms]', desc: 'Chờ phần tử xuất hiện (tối đa 10000 ms)' },
};

function help() {
  const w = Math.max(...Object.values(CMDS).map((c) => c.use.length));
  console.log('Cách dùng: node bridge.js <lệnh> [tab] [tham số...]   (máy chủ: node bridge.js serve)\n');
  for (const c of Object.values(CMDS)) console.log('  ' + c.use.padEnd(w) + '  ' + c.desc);
  console.log('\nNhiều hồ sơ Chrome: thêm --ho-so <id|một phần email> (xem: node bridge.js hoso). Lệnh có số tab tự đi đúng hồ sơ.');
  console.log('Toạ độ x,y tính theo pixel ảnh chụp (shot). Quy trình: links -> click/type -> shot để xem.');
  console.log('Nút thanh toán/xoá/gửi bị chặn; type bị chặn với ô mật khẩu/thẻ/OTP.');
}

// Kiểm tra cú pháp trước khi gửi; trả về { tab, args } hoặc ném lỗi.
function parse(cmd, rest) {
  const c = CMDS[cmd];
  if (!c) throw new Error('Lệnh không rõ: ' + cmd + ' (xem: node bridge.js help)');
  if (!c.tab) return { tab: undefined, args: rest };
  const [tab, ...args] = rest;
  const bad = (m) => new Error(m + '\n  Cú pháp: node bridge.js ' + c.use);
  if (tab === undefined || tab === '') throw bad('Thiếu số tab (xem: node bridge.js tabs)');
  if (!/^\d+$/.test(tab)) throw bad('Số tab không hợp lệ: ' + tab);
  if (args.length < (c.need || 0)) throw bad('Thiếu tham số');
  for (const i of c.num || []) {
    if (args[i] === undefined) continue;
    if (!/^-?\d+(\.\d+)?$/.test(args[i])) throw bad('Tham số phải là số: ' + args[i]);
    const m = c.max && c.max[i];
    if (m !== undefined && (Number(args[i]) < 0 || Number(args[i]) > m)) throw bad('Thời gian phải từ 0 đến ' + m + ' ms');
  }
  if (cmd === 'key' && !KEYS.includes(args[0])) throw bad('Phím không hỗ trợ: ' + args[0] + '. Dùng: ' + KEYS.join(', '));
  if (cmd === 'type' && args[2] !== undefined && args[2] !== 'clear') throw bad('Tham số thứ ba chỉ có thể là "clear" (nhớ đặt chữ trong ngoặc kép)');
  return { tab, args };
}

async function client(all) {
  // --ho-so <id|một phần email>: chọn hồ sơ Chrome (mặc định lấy biến môi trường BRIDGE_HOSO)
  let profile = process.env.BRIDGE_HOSO || undefined;
  const k = all.indexOf('--ho-so');
  if (k >= 0) { profile = all[k + 1]; all = all.slice(0, k).concat(all.slice(k + 2)); if (!profile) throw new Error('Thiếu giá trị sau --ho-so'); }
  const [cmd, ...rest] = all;
  if (!cmd || cmd === 'help' || cmd === '-h' || cmd === '--help') { help(); return; }
  const { tab, args } = parse(cmd, rest);
  let res;
  try {
    res = await fetch('http://127.0.0.1:' + PORT + '/cmd', {
      method: 'POST', headers: { 'X-Token': token(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd, tab, args: cmd === 'shot' ? [] : args, profile }),
    });
  } catch (e) { throw new Error('Không kết nối được 127.0.0.1:' + PORT + ' (đã chạy "node bridge.js serve" chưa?)'); }
  const j = await res.json();
  if (j.error || !res.ok) throw new Error(j.error || 'HTTP ' + res.status);
  if (cmd === 'shot') { fs.writeFileSync(args[0], Buffer.from(j.result.png, 'base64')); console.log('Đã chụp', args[0]); return; }
  const out = typeof j.result === 'string' ? j.result : JSON.stringify(j.result, null, 1);
  console.log(out.replace(/cpsess\d+/g, 'cpsess***'));
}

const argv = process.argv.slice(2);
if (argv[0] === 'serve') serve();
else client(argv).catch((e) => { console.error('Lỗi:', e.message); process.exitCode = 1; });
