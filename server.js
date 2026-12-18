// Noel nas Alturas: servidor do jogo + ponte de presentes da live do TikTok
// Serve o jogo (pasta public) e repassa presentes, curtidas e seguidores da live
// para o jogo aberto no navegador, por WebSocket no caminho /ws.

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { TikTokLiveConnection, WebcastEvent, UserOfflineError } from 'tiktok-live-connector';

const USER = (process.env.TIKTOK_USER || 'jeff100midia').replace(/^@/, '');
const PORT = process.env.PORT || 3000;
const DIR = path.dirname(fileURLToPath(import.meta.url));
const PAGE = path.join(DIR, 'public', 'index.html');

// ---------- site ----------
const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/saude') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, usuario: USER, status }));
  }
  if (url === '/' || url === '/index.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
    return fs.createReadStream(PAGE).pipe(res);
  }
  const pg = ['times', 'cavalos'].find(n => url === '/' + n || url === '/' + n + '.html'); if (pg) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' }); return fs.createReadStream(path.join(DIR, 'public', pg + '.html')).pipe(res); } res.writeHead(404); res.end('Nao encontrado');
});

// ---------- ponte para o jogo ----------
const wss = new WebSocketServer({ server, path: '/ws' });
let status = { live: false, texto: 'Aguardando a live de @' + USER };

function send(event, data) {
  const msg = JSON.stringify({ event, data });
  for (const c of wss.clients) if (c.readyState === 1) c.send(msg);
}
function setStatus(live, texto) {
  status = { live, texto };
  console.log('[status]', texto);
  send('status', status);
}
wss.on('connection', ws => {
  ws.send(JSON.stringify({ event: 'status', data: status }));
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
});
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false; ws.ping();
  }
}, 25000);

// ---------- conexão com a live ----------
let conn = null, tentando = false;
const quem = u => ({ uniqueId: u?.uniqueId || u?.displayId || '', nickname: u?.nickname || u?.uniqueId || u?.displayId || '' });

async function conectar() {
  if (tentando) return;
  tentando = true;
  try {
    conn = new TikTokLiveConnection(USER, { processInitialData: false });

    conn.on(WebcastEvent.GIFT, d => {
      const g = d.gift || {}, gd = d.giftDetails || {};
      const ev = {
        giftName: g.name || gd.giftName || d.extendedGiftInfo?.name || '',
        giftType: Number(g.type ?? gd.giftType ?? d.extendedGiftInfo?.type ?? 0),
        repeatEnd: !!d.repeatEnd,
        repeatCount: d.repeatCount || 1,
        diamondCount: g.diamondCount || gd.diamondCount || d.extendedGiftInfo?.diamond_count || 0,
        ...quem(d.user)
      };
      if (ev.giftType !== 1 || ev.repeatEnd) console.log('[presente]', ev.giftName || '(sem nome)', 'x' + ev.repeatCount, '| ' + ev.diamondCount + ' diamante(s) | de', ev.nickname);
      send('gift', ev);
    });
    conn.on(WebcastEvent.LIKE, d => {
      const n = Number(d.count ?? d.likeCount ?? 1) || 1;
      console.log('[curtida]', n, 'de', quem(d.user).nickname);
      send('like', { likeCount: n, ...quem(d.user) });
    });
    conn.on(WebcastEvent.CHAT, d => {
      const texto = String(d.content || d.comment || '').slice(0, 80);
      console.log('[comentario]', quem(d.user).nickname + ':', texto);
      send('chat', { comment: texto, ...quem(d.user) });
    });
    conn.on(WebcastEvent.FOLLOW, d => send('follow', quem(d.user)));
    conn.on(WebcastEvent.STREAM_END, () => { setStatus(false, 'A live terminou'); depois(); });
    conn.on('disconnected', () => { setStatus(false, 'Conexão com a live caiu, tentando de novo'); depois(); });
    conn.on('error', e => console.log('[erro]', String(e?.info || e?.message || e).slice(0, 1500)));

    const st = await conn.connect();
    setStatus(true, 'Conectado na live de @' + USER);
    console.log('roomId', st.roomId);
  } catch (e) {
    const offline = e instanceof UserOfflineError || /offline|not live/i.test(String(e?.message || e));
    console.log('[conexao]', offline ? 'usuario offline' : String(e?.message || e?.info || e).slice(0, 1500));
    setStatus(false, offline ? 'Aguardando a live de @' + USER : 'Procurando a live de @' + USER + '…');
    depois(offline ? 30 : 20);
  } finally {
    tentando = false;
  }
}
let timer = null;
function depois(seg = 30) {
  if (timer) return;
  try { conn?.removeAllListeners?.(); conn?.disconnect?.(); } catch {}
  timer = setTimeout(() => { timer = null; conectar(); }, seg * 1000);
}

server.listen(PORT, () => {
  console.log('Noel nas Alturas rodando na porta', PORT, '| live de @' + USER);
  const ips = Object.values(os.networkInterfaces()).flat()
    .filter(i => i && (i.family === 'IPv4' || i.family === 4) && !i.internal).map(i => i.address);
  console.log('');
  console.log('===== NO IPHONE (mesmo Wi-Fi), abra no Safari: =====');
  ips.forEach(ip => { console.log('   Noel:  http://' + ip + ':' + PORT + '/#obs'); console.log('   Times: http://' + ip + ':' + PORT + '/times#obs'); console.log('   Cavalos: http://' + ip + ':' + PORT + '/cavalos#obs'); });
  console.log('===== Deixe esta janela aberta durante a live =====');
  console.log('');
  conectar();
});
