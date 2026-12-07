// Cầu nối giữa Claude và extension. Chỉ nghe 127.0.0.1, bắt buộc khoá ngẫu nhiên trong extension/token.json.
//   node bridge.js serve
//   node bridge.js help                                  (in danh sách lệnh, không gọi máy chủ)
//   node bridge.js <tabs|open|selfreload>                (không cần tab)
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
  let poller = null;

  const send = (res, code, obj) => { if (!res.writableEnded) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); } };
  const flush = () => {
    if (!poller || !queue.length) return;
    const p = poller;
    poller = null;
    clearTimeout(p.timer);
    send(p.res, 200, queue.shift());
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
        if (poller) { clearTimeout(poller.timer); send(poller.res, 200, {}); }
        const me = { res, timer: setTimeout(() => { if (poller === me) poller = null; send(res, 200, {}); }, 20000) };
        poller = me;
        res.on('close', () => { if (poller === me) { clearTimeout(me.timer); poller = null; } });
        flush();
      } else if (req.url === '/result') {
        const w = waiting.get(j.id);
        if (w) { waiting.delete(j.id); clearTimeout(w.timer); send(w.res, 200, j); }
        send(res, 200, {});
      } else if (req.url === '/cmd') {
        const job = { id: crypto.randomUUID(), cmd: j.cmd, tab: j.tab, args: j.args };
        const timer = setTimeout(() => {
          waiting.delete(job.id);
          const i = queue.indexOf(job);
          if (i >= 0) queue.splice(i, 1);
          send(res, 504, { error: 'Extension chưa phản hồi (chưa kết nối tab nào?)' });
        }, 15000);
        waiting.set(job.id, { res, timer });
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
  console.log('\nToạ độ x,y tính theo pixel ảnh chụp (shot). Quy trình: links -> click/type -> shot để xem.');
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

async function client([cmd, ...rest]) {
  if (!cmd || cmd === 'help' || cmd === '-h' || cmd === '--help') { help(); return; }
  const { tab, args } = parse(cmd, rest);
  let res;
  try {
    res = await fetch('http://127.0.0.1:' + PORT + '/cmd', {
      method: 'POST', headers: { 'X-Token': token(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd, tab, args: cmd === 'shot' ? [] : args }),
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
