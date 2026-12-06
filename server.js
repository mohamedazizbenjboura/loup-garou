'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');
const E = require('./engine.js');            // moteur de jeu complet (toutes les règles / tous les rôles)
const BOTS = require('./bots.js');           // joueurs-robots (jouent, votent, débattent)
const PORT = process.env.PORT || 3000;
const PUB = path.join(__dirname, 'public');
const ROLES = E.ROLES;
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json' };

const server = http.createServer((req, res) => {
  let p; try { p = decodeURIComponent(req.url.split('?')[0]); } catch { res.writeHead(400); return res.end(); }
  if (p === '/config.js') { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }); return res.end('window.LOUP_WS = null;'); }
  if (p === '/health') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
  if (p === '/') p = '/index.html';
  const f = path.join(PUB, path.normalize(p));
  if (f !== PUB && !f.startsWith(PUB + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, d) => {
    if (e) { res.writeHead(404); return res.end('404'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
    res.end(d);
  });
});

const wss = new WebSocketServer({ server });
const rooms = new Map();
// keep-alive: stops proxies (Render...) from closing idle WebSockets
setInterval(() => wss.clients.forEach(c => { try { if (c.readyState === 1) c.ping(); } catch (e) {} }), 25000).unref();
const uid = () => Math.random().toString(36).slice(2, 10);
const GRACE = +(process.env.GRACE_MS || 20000);   // delai laisse a un joueur deconnecte pour revenir (reconnexion) avant d'etre retire de la partie
const newCode = () => { let c; do { c = Math.random().toString(36).slice(2, 6).toUpperCase(); } while (rooms.has(c)); return c; };
const send = (ws, m) => ws && ws.readyState === 1 && ws.send(JSON.stringify(m));
const clean = s => String(s || '').replace(/[<>]/g, '').trim().slice(0, 16);

/* ================= ÉTAT ENVOYÉ ================= */
function bc(r) {
  const s = E.pub(r);
  r.lastBc = Date.now();
  for (const p of r.players.values()) if (p.ws) send(p.ws, { t: 'state', s, p: E.priv(r, p.id) });
  if (r.g && r.g.dawnWait) armDawn(r);                        // le dernier rôle vient d'agir : le soleil attend la fin de la narration
  BOTS.kick(r, API);                                          // les robots réagissent au nouvel état (avec un délai « humain »)
}
const humansLeft = r => [...r.players.values()].some(x => !x.bot && !x.left);
function closeRoom(r) { clearTimeout(r.dawnTimer); r.dawnTimer = null; BOTS.closeRoom(r); rooms.delete(r.code); }

/* ================= RYTHME DE LA NUIT =================
   Chaque navigateur signale { t:'narr', busy } : vrai tant que son Narrateur parle (ou qu'une cinématique est à l'écran).
   Le serveur n'enchaîne alors ni l'action d'un robot ni le lever du soleil : la narration n'a plus jamais de retard sur le jeu,
   la 2e nuit (après un mort au vote) se déroule comme la 1re, et il y a toujours un vrai silence entre le dernier rôle et le soleil.
   PACE_SCALE=1 par défaut ; 0.05 pour les tests accélérés ; 0 désactive tout (comportement d'origine). */
const PACE = () => { const v = parseFloat(process.env.PACE_SCALE); return v >= 0 ? v : 1; };
const QUIET_BOT = 700, QUIET_DAWN = 1800, DAWN_MIN = 1500, STUCK_MS = 40000;
/* Vrai si aucun humain connecté n'est en train d'écouter la narration depuis au moins `quiet` ms. */
function calm(r, quiet) {
  const k = PACE(); if (!k) return true;
  const now = Date.now();
  for (const p of r.players.values()) {
    const n = p.narr; if (p.bot || p.left || p.off || !p.ws || !n) continue;     // pas de client rythmé : on ne l'attend pas
    if (n.busy) { if (now - n.since < STUCK_MS) return false; continue; }      // bloqué depuis trop longtemps : on ne l'attend plus
    if (now - n.idleSince < quiet * k) return false;
  }
  return now - (r.lastBc || 0) >= 350 * k;                                    // laisse au navigateur le temps de signaler qu'il se remet à parler après ce nouvel état
}
function armDawn(r) {
  if (r.dawnTimer || r.closed) return;
  const t0 = Date.now();
  const tick = () => {
    r.dawnTimer = null;
    if (r.closed || !r.g || !r.g.dawnWait) return;
    const k = PACE(), now = Date.now();
    if ((now - r.lastBc >= DAWN_MIN * k && calm(r, QUIET_DAWN)) || now - t0 > 60000) { if (E.dawn(r)) bc(r); return; }
    r.dawnTimer = setTimeout(tick, 120); if (r.dawnTimer.unref) r.dawnTimer.unref();
  };
  r.dawnTimer = setTimeout(tick, 120); if (r.dawnTimer.unref) r.dawnTimer.unref();
}

/* Vote du Chef : même fonction pour les humains et les robots */
function castVote(r, id, target) {
  if (r.phase !== 'vote' || !r.players.has(id) || !r.cands.includes(target) || r.votes[id]) return false;
  r.votes[id] = target;
  if (Object.keys(r.votes).length === r.players.size) {
    const cnt = {}; Object.values(r.votes).forEach(t => cnt[t] = (cnt[t] || 0) + 1);
    const max = Math.max(...Object.values(cnt)), top = Object.keys(cnt).filter(k => cnt[k] === max);
    r.tally = cnt;
    if (top.length === 1) { r.chief = top[0]; r.phase = 'play'; r.speaker = null; }
    else { r.cands = top; r.votes = {}; r.round++; }
  }
  return true;
}
/* Débat écrit (humains, voix transcrite, robots) : visible par tous, uniquement le jour */
const MAXCHAT = 120;
function sayMsg(r, id, text, opts) {
  const p = r.players.get(id), g = r.g;
  if (!p || r.phase !== 'game' || !g || !g.alive[id] || g.muted === id) return false;     // chat écrit ouvert à tout moment (sauf morts et muets)
  text = String(text || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 220);
  if (!text) return false;
  const now = Date.now();
  if (p.lastSay && now - p.lastSay < (p.bot ? 120 : 800)) return false;     // anti-flood
  p.lastSay = now;
  r.chatN = (r.chatN || 0) + 1;
  (r.chat = r.chat || []).push({ i: r.chatN, id, name: p.name, text, bot: !!p.bot, n: g.night, v: !!(opts && opts.voice) });   // v : message dit À VOIX HAUTE (robot qui a la parole) ; sinon texte seul
  if (r.chat.length > MAXCHAT) r.chat.splice(0, r.chat.length - MAXCHAT);
  return true;
}
function setSpeaker(r, who) {                                  // un Chef-robot donne la parole (mêmes règles que pour un humain)
  if (E.giveFloor(r, r.chief, who)) bc(r);
}
const API = { bc, vote: castVote, say: sayMsg, speaker: setSpeaker, calm: r => calm(r, QUIET_BOT) };

/* Qui peut mettre fin à la partie pour tout le monde ? Le Chef (s'il est humain et présent) ; sinon l'hôte. */
function bossOf(r) {
  const c = r.chief && r.players.get(r.chief);
  return (c && !c.bot && !c.left) ? c.id : r.host;
}
function endParty(r, why) {
  for (const p of r.players.values()) if (p.ws) send(p.ws, { t: 'closed', m: why });
  closeRoom(r);
}

/* ================= RÉSEAU ================= */
wss.on('connection', ws => {
  let id = uid(), room = null;
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'ping') return send(ws, { t: 'pong' });
    if (m.t === 'resume' && !room) {                              // reconnexion : le joueur reprend sa place (meme id, meme role)
      const r0 = rooms.get(String(m.code || '').toUpperCase().trim()), p0 = r0 && r0.players.get(String(m.id || ''));
      if (!r0 || !p0 || p0.left || !p0.tok || p0.tok !== m.tok) return send(ws, { t: 'err', m: 'Session expir\u00e9e : la partie t\u2019a retir\u00e9.', fatal: true });
      if (p0.timer) { clearTimeout(p0.timer); p0.timer = null; }
      p0.off = false;
      const old = p0.ws; p0.ws = ws; id = p0.id; room = r0;
      if (old && old !== ws) { try { old.close(); } catch (e) {} }
      send(ws, { t: 'hello', id, tok: p0.tok, code: r0.code, resumed: true }); bc(r0); return;
    }
    if (m.t === 'endparty' && room) {                            // « Terminer la partie » : réservé au Chef (ou à l'hôte tant qu'il n'y a pas de Chef humain)
      if (id !== bossOf(room)) return send(ws, { t: 'err', m: 'Seul le Chef peut mettre fin \u00e0 la partie.' });
      const r2 = room; room = null; endParty(r2, 'Le Chef a mis fin \u00e0 la partie.'); return;
    }
    if (m.t === 'leave' && room) {                               // depart volontaire : pas de delai de grace
      const r1 = room, p1 = r1.players.get(id); room = null;
      if (p1) { if (p1.timer) clearTimeout(p1.timer); p1.ws = null; dropPlayer(r1, id); }
      return;
    }
    if (m.t === 'create' && !room) {
      const size = Math.min(18, Math.max(4, parseInt(m.size) || 8));
      room = { code: newCode(), size, host: id, phase: 'lobby', players: new Map(), roles: {}, votes: {}, cands: [], chief: null, speaker: null, round: 0, tally: null, g: null, chat: [], chatN: 0, pace: PACE() > 0 };
      rooms.set(room.code, room);
      const tok = uid() + uid();
      room.players.set(id, { id, name: clean(m.name) || 'Villageois', ws, tok });
      send(ws, { t: 'hello', id, tok, code: room.code }); bc(room); return;
    }
    if (m.t === 'join' && !room) {
      const r = rooms.get(String(m.code || '').toUpperCase().trim());
      if (!r) return send(ws, { t: 'err', m: 'Salle introuvable.' });
      if (r.phase !== 'lobby' || r.players.size >= r.size) return send(ws, { t: 'err', m: 'Salle pleine ou partie en cours.' });
      room = r;
      const tok = uid() + uid();
      r.players.set(id, { id, name: clean(m.name) || 'Villageois', ws, tok });
      if (r.players.size === r.size) r.phase = 'roles';
      send(ws, { t: 'hello', id, tok, code: r.code }); bc(r); return;
    }
    if (!room) return;
    const r = room;
    if (m.t === 'sig') { const to = r.players.get(m.to); if (to) send(to.ws, { t: 'sig', from: id, data: m.data }); }
    else if (m.t === 'narr') {                                                                            // le navigateur signale si son Narrateur / sa cinématique est en cours
      const p = r.players.get(id), now = Date.now(), busy = !!m.busy; if (!p) return;
      const o = p.narr || { busy: false, since: now, idleSince: now };
      if (busy && !o.busy) { o.since = now; } if (!busy && o.busy) { o.idleSince = now; }
      o.busy = busy; p.narr = o;
    }
    else if (m.t === 'addbot' && id === r.host) { if (BOTS.addBot(r)) bc(r); }                       // « + robot » sous un emplacement libre
    else if (m.t === 'fillbots' && id === r.host) { let n = 0; while (BOTS.addBot(r)) n++; if (n) bc(r); }   // remplit tous les emplacements libres
    else if (m.t === 'rmbot' && id === r.host) { if (BOTS.removeBot(r, String(m.id || ''))) bc(r); }
    else if (m.t === 'say') { if (sayMsg(r, id, m.text)) bc(r); }
    else if (m.t === 'role' && r.phase === 'roles') {
      const def = ROLES.find(x => x.id === m.id); if (!def) return;
      const cur = r.roles[def.id] || 0, d = m.d > 0 ? 1 : -1, next = cur + d;
      if (next < 0 || next > (def.max || r.size)) return;
      if (d > 0) { const t = { ...r.roles, [def.id]: next }; if (E.total({ roles: t }) > E.need({ size: r.size, roles: t })) return; }
      if (next === 0) delete r.roles[def.id]; else r.roles[def.id] = next;
      bc(r);
    } else if (m.t === 'lock' && r.phase === 'roles' && id === r.host) {
      const err = E.validateLock(r); if (err) return send(ws, { t: 'err', m: err });
      r.phase = 'vote'; r.votes = {}; r.tally = null; r.round = 0; r.cands = [...r.players.keys()]; bc(r);
    } else if (m.t === 'vote') { if (castVote(r, id, m.target)) bc(r); }
    else if (m.t === 'speak') {
      if (r.phase === 'game') { if (E.giveFloor(r, id, String(m.id || ''))) bc(r); }          // débat tour à tour : le Chef choisit qui parle (seul), quand personne ne parle
      else if (r.phase === 'play' && id === r.chief) { r.speaker = (m.id && r.players.has(m.id)) ? m.id : null; bc(r); }
    } else if (m.t === 'pass') { if (r.phase === 'game' && E.passFloor(r, id)) bc(r); }       // « passe » : le parleur (ou le Chef) rend la parole
    else if (m.t === 'start' && r.phase === 'play' && id === r.host) {
      const err = E.validateLock(r); if (err) return send(ws, { t: 'err', m: 'Les rôles ne correspondent plus : recommencez. (' + err + ')' });
      r.chat = []; r.chatN = 0; r.botMem = {};
      E.startGame(r); bc(r);
    } else if (m.t === 'tovote' && r.phase === 'game' && id === r.chief) {
      if (E.toVote(r)) bc(r);
    } else if (m.t === 'act') { E.act(r, id, m); bc(r); }
    else if (m.t === 'restart' && id === r.host && r.phase !== 'lobby') {
      for (const [pid, p] of r.players) if (p.left) r.players.delete(pid);
      r.size = r.players.size; r.phase = 'roles'; r.roles = {}; r.votes = {}; r.chief = null; r.speaker = null; r.tally = null; r.g = null; clearTimeout(r.dawnTimer); r.dawnTimer = null;
      r.chat = []; r.chatN = 0; r.botMem = {};
      for (const p of r.players.values()) if (p.bot) { clearTimeout(p.botTimer); clearTimeout(p.sayTimer); p.botKey = null; p.botFired = null; }
      bc(r);
    }
  });
  ws.on('close', code => {
    if (!room) return;
    const r = room, p = r.players.get(id); if (!p || p.ws !== ws || r.closed) return;     // ancienne connexion deja remplacee par une reconnexion (ou salle deja fermee)
    if (code === 1001) { room = null; p.ws = null; if (p.timer) clearTimeout(p.timer); dropPlayer(r, id); return; }   // 1001 = le navigateur a quitte la page (rafraichir / fermer l'onglet) : sortie immediate, pas de place fantome
    p.ws = null; p.off = true; bc(r);                                       // le Chef voit tout de suite qui est hors ligne
    if (p.timer) clearTimeout(p.timer);
    p.timer = setTimeout(() => { p.timer = null; if (p.ws || !r.players.has(p.id)) return; dropPlayer(r, p.id); }, GRACE);
    if (p.timer.unref) p.timer.unref();
  });
});

/* retire vraiment un joueur (apres le delai de grace, ou s'il quitte volontairement) */
function dropPlayer(r, id) {
  {
    const p = r.players.get(id); if (!p) return;
    if (r.phase === 'game' && r.g) {
      E.playerLeft(r, id);                                   // meurt, passe les étapes en attente, vérifie la victoire
      if (!humansLeft(r)) return closeRoom(r);               // plus aucun humain : les robots ne gardent pas la salle ouverte
      if (r.host === id) r.host = [...r.players.values()].find(x => !x.bot && !x.left).id;
      if (r.speaker === id) r.speaker = null;
      return bc(r);
    }
    r.players.delete(id); delete r.votes[id];
    if (!humansLeft(r)) return closeRoom(r);
    if (r.host === id) r.host = [...r.players.values()].find(x => !x.bot && !x.left).id;
    if (r.speaker === id) r.speaker = null;
    if (r.phase !== 'lobby') {
      r.size = r.players.size;
      if (r.chief === id) { r.chief = null; r.phase = 'vote'; r.votes = {}; r.cands = [...r.players.keys()]; r.tally = null; }
      else if (r.phase === 'roles' || r.phase === 'vote') { r.cands = r.cands.filter(c => r.players.has(c)); if (r.phase === 'roles') r.roles = {}; }
    }
    bc(r);
  }
}

if (require.main === module) server.listen(PORT, () => console.log(`🩸 Loup-Garou prêt sur http://localhost:${PORT}`));
module.exports = server;
