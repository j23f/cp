// 双人联网坦克对战 —— WebSocket 中继服务器
// 职责：提供静态文件(index.html) + 房间匹配 + 转发消息（不跑游戏逻辑，主机端跑物理）
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const DIR = path.resolve(__dirname);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'text/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.json': 'application/json'
};

// ---------- 静态文件服务 ----------
const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
  const filePath = path.join(DIR, path.normalize(urlPath));
  if (!filePath.startsWith(DIR)) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not Found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  });
});

// ---------- WebSocket ----------
const wss = new WebSocketServer({ server, path: '/ws' });
const rooms = new Map(); // roomId -> { host, guest }

function genRoom() {
  let id;
  do { id = Math.random().toString(36).slice(2, 6).toUpperCase(); } while (rooms.has(id));
  return id;
}
function send(ws, obj) {
  if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj));
}

wss.on('connection', (ws) => {
  ws.roomId = null;
  ws.role = null;
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }

    if (msg.t === 'create') {
      const id = genRoom();
      rooms.set(id, { host: ws, guest: null });
      ws.roomId = id; ws.role = 'host';
      send(ws, { t: 'created', room: id });

    } else if (msg.t === 'join') {
      const r = rooms.get(msg.room);
      if (!r) { send(ws, { t: 'err', msg: '房间不存在' }); return; }
      if (r.guest) { send(ws, { t: 'err', msg: '房间已满' }); return; }
      r.guest = ws; ws.roomId = msg.room; ws.role = 'guest';
      send(ws, { t: 'joined' });
      send(r.host, { t: 'peer_joined' });   // 通知主机：对手已加入，开始游戏

    } else if (msg.t === 'ginput') {
      // 从机输入 -> 转发给主机
      const r = rooms.get(ws.roomId);
      if (r && r.host) send(r.host, { t: 'ginput', dirX: msg.dirX, dirY: msg.dirY, fire: msg.fire });

    } else if (msg.t === 'state') {
      // 主机状态 -> 转发给从机
      const r = rooms.get(ws.roomId);
      if (r && r.guest) send(r.guest, { t: 'state', cars: msg.cars, balls: msg.balls });

    } else if (msg.t === 'req_restart') {
      // 从机请求重开 -> 转发给主机
      const r = rooms.get(ws.roomId);
      if (r && r.host) send(r.host, { t: 'req_restart' });

    } else if (msg.t === 'restart') {
      // 主机广播重开 -> 转发从机
      const r = rooms.get(ws.roomId);
      if (r && r.guest) send(r.guest, { t: 'restart' });

    } else if (msg.t === 'over') {
      // 主机广播结束 -> 转发从机
      const r = rooms.get(ws.roomId);
      if (r && r.guest) send(r.guest, { t: 'over', winner: msg.winner });
    }
  });

  ws.on('close', () => {
    const r = rooms.get(ws.roomId);
    if (!r) return;
    if (ws.role === 'host') {
      if (r.guest) send(r.guest, { t: 'peer_left' });
      rooms.delete(ws.roomId);
    } else if (ws.role === 'guest') {
      r.guest = null;
      send(r.host, { t: 'peer_left' });
    }
  });
});

server.listen(PORT, () => {
  console.log(`双人坦克服务器已启动: http://localhost:${PORT}`);
});
