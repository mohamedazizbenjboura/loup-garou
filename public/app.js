const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');
const STUN = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
let ws, me = null, S = null, PV = null, ROLES = [], stream = null, muted = false, ac = null, myVote = null, sel = [], selFor = null, poison = false;
const peers = new Map(), analysers = [];
fetch('/roles.json').then(r => r.json()).then(r => { ROLES = r; if (S) render(); });
const POW = {
  villageois: 'Trouve les loups et vote pour les éliminer.',
  loup: 'Chaque nuit, les loups choisissent ensemble une victime.',
  'loup-noir': 'Loup. Une fois par partie, réduit un joueur au silence : il ne peut ni parler ni se défendre, et s\'il est le plus voté il est éliminé directement.',
  'loup-ancien': 'Loup. Survit la première fois que le village vote contre lui.',
  voyante: 'Chaque nuit, découvre le vrai rôle d\'un joueur.',
  sorciere: 'Une potion de vie et une potion de mort, une fois chacune.',
  chasseur: 'Quand il meurt, il emporte quelqu\'un avec lui.',
  cupidon: 'La première nuit, lie deux joueurs en amoureux : si l\'un meurt, l\'autre aussi.',
  salvateur: 'Protège un joueur chaque nuit (pas le même deux nuits de suite).',
  ancien: 'Survit à la première attaque des loups.',
  idiot: 'Si le village vote contre lui, il survit mais ne vote plus.',
  bouc: 'En cas d\'égalité au vote, c\'est lui qui meurt, puis il choisit qui pourra voter le lendemain.',
  'loup-blanc': 'Solitaire. Joue avec les loups, mais les nuits paires il peut dévorer un autre loup. Il gagne seul : dernier survivant.',
  infect: 'Loup. Une fois par partie, infecte la victime des loups : elle survit, rejoint la meute et garde son pouvoir.',
  'petite-fille': 'Peut espionner les loups la nuit… mais risque d\'être repérée (1 chance sur 4).',
  voleur: 'La 1re nuit, peut échanger sa carte contre l\'une des 2 cartes restées au centre (obligé si ce sont 2 loups).',
  corbeau: 'Chaque nuit, désigne un joueur qui aura 2 voix contre lui au prochain vote.',
  renard: 'Chaque nuit, flaire un joueur et ses 2 voisins : y a-t-il un loup ? Sinon, il perd son pouvoir.',
  montreur: 'Chaque matin, l\'ours grogne si un loup est voisin direct du Montreur.',
  soeur: 'La 1re nuit, tu reconnais ta sœur. Vous pouvez vous faire confiance.',
  frere: 'La 1re nuit, tu reconnais tes frères. Vous pouvez vous faire confiance.',
  servante: 'Quand un joueur est éliminé au vote, elle peut prendre son rôle avant qu\'il soit révélé.',
  enfant: 'La 1re nuit, choisit un modèle. Si son modèle meurt, il devient Loup-Garou.',
  comedien: 'Chaque nuit, joue l\'un des 3 pouvoirs proposés (une seule fois chacun).',
  juge: 'Une fois par partie, peut exiger un second vote le même jour.',
  chevalier: 'S\'il est dévoré par les loups, le premier loup à sa gauche meurt la nuit suivante.',
  flutiste: 'Solitaire. Chaque nuit, enchante 2 joueurs. Il gagne quand tous les survivants sont enchantés.',
  ange: 'Solitaire. Il gagne s\'il est éliminé (loups ou vote) dès le premier tour de jeu.'
};
const CAMPN = { village: 'Camp du Village', loups: 'Camp des Loups', solo: 'Solitaire' };
/* Micros : par défaut TOUT LE MONDE est coupé le jour. Seul le joueur à qui le Chef a donné la parole (ou l'accusé qui se défend) est entendu.
   Mets OPEN_MIC_VOTE = true pour rouvrir les micros de tous pendant le vote du village. */
const OPEN_MIC_VOTE = false;
const tipOf = r => `<span class="tip" role="tooltip"><b>${r.icon} ${esc(r.name)}</b><em>${CAMPN[r.camp] || ''}</em>${esc(POW[r.id] || 'Joue comme un simple ' + (r.camp === 'loups' ? 'loup.' : 'villageois.'))}</span>`;
document.addEventListener('pointerdown', () => { window.FX && FX.init(); window.NARR && NARR.init(); }, { once: true });
const roleInfo = id => ROLES.find(r => r.id === id) || { id, name: id, icon: '❔', camp: 'village' };
const tx = o => { if (ws && ws.readyState === 1) { ws.send(JSON.stringify(o)); return true; } toast('Connexion au serveur perdue : action non envoy\u00e9e.'); return false; };
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 3800); }

/* ---------- ACCUEIL ---------- */
function home() {
  document.body.classList.remove('night', 'day');
  app.innerHTML = `
  <img class="brand" src="img/logo.webp" alt=""><h1 class="title">LOUP-GAROU</h1><p class="sub">LA NUIT TOMBE SUR LE VILLAGE</p>
  <div class="panel home">
    <label>Ton nom</label><input id="name" maxlength="16" placeholder="Villageois">
    <label>Nombre de joueurs</label><select id="size">${Array.from({ length: 15 }, (_, i) => i + 4).map(n => `<option ${n === 8 ? 'selected' : ''}>${n}</option>`).join('')}</select>
    <button class="wide" data-act="create">🩸 Créer une salle</button>
    <div class="or">— ou —</div>
    <label>Code de la salle</label><input id="code" maxlength="4" placeholder="ABCD" style="text-transform:uppercase;letter-spacing:6px;text-align:center">
    <button class="wide ghost" data-act="join">Rejoindre</button>
  </div>`;
}
async function mic() {
  window.FX && FX.init();
  if (!ac) ac = new (window.AudioContext || window.webkitAudioContext)();
  ac.resume && ac.resume();
  if (stream) return;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); stream.getAudioTracks().forEach(t => t.enabled = false); }   // micro COUPÉ par défaut : applyAudio() ne l'ouvre que pour celui qui a la parole
  catch (e) { toast('Micro refusé ou indisponible (utilise localhost ou HTTPS).'); }
}
/* ---------- CONNEXION : battement de coeur + reconnexion automatique (reprise de la place) ---------- */
let sess = null, hb = null, lastRx = 0, reconnecting = false, leaving = false;
const nap = ms => new Promise(r => setTimeout(r, ms));
const wsUrlNow = () => window.LOUP_WS ? String(window.LOUP_WS).trim() : (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
function openWS(ms) {
  return new Promise(res => {
    let w, done = false; try { w = new WebSocket(wsUrlNow()); } catch (e) { return res(null); }
    const t = setTimeout(() => { if (!done) { done = true; try { w.close(); } catch (e) {} res(null); } }, ms);
    w.onopen = () => { if (done) { try { w.close(); } catch (e) {} return; } done = true; clearTimeout(t); res(w); };
    w.onclose = () => { if (!done) { done = true; clearTimeout(t); res(null); } };
  });
}
function bind(w) {
  ws = w; lastRx = Date.now();
  w.onmessage = e => { lastRx = Date.now(); let m; try { m = JSON.parse(e.data); } catch (x) { return; } onMsg(m); };
  w.onclose = () => { if (w !== ws) return; if (me && !leaving) reconnect(); };
  clearInterval(hb);
  hb = setInterval(() => {
    if (!ws || ws.readyState !== 1) return;
    if (Date.now() - lastRx > 50000) { try { ws.close(); } catch (e) {} return; }   // plus rien depuis 50 s : connexion morte -> reconnexion
    try { ws.send('{"t":"ping"}'); } catch (e) {}
  }, 15000);
}
async function reconnect() {
  if (reconnecting || !sess) return;
  reconnecting = true; toast('Connexion perdue : reconnexion\u2026');
  const t0 = Date.now(); let n = 0;
  while (sess && !leaving && Date.now() - t0 < 60000) {
    const w = await openWS(Math.min(10000, 4000 + n * 2000)); n++;
    if (w && sess) {
      bind(w); w.send(JSON.stringify({ t: 'resume', code: sess.code, id: sess.id, tok: sess.tok }));
      const t1 = Date.now();
      while (reconnecting && ws === w && w.readyState === 1 && Date.now() - t1 < 8000) await nap(150);
      if (!reconnecting) return;                                   // le serveur a repondu : on est de retour
      try { w.close(); } catch (e) {}
    }
    if (!sess) break;
    await nap(Math.min(3000, 800 + n * 400));
  }
  reconnecting = false;
  if (sess && !leaving) { toast('Connexion perdue.'); reset(); home(); }
}
async function start(first) {
  leaving = false; reconnecting = false;
  const wsUrl = window.LOUP_WS ? String(window.LOUP_WS).trim() : (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
  (window.__wsLog = window.__wsLog || []).push('start'); const micP = Promise.race([mic(), new Promise(r => setTimeout(r, 12000))]);
  let opened = false;
  for (let i = 0; i < 5; i++) {
    if (opened) break;
    if (i === 1) toast('R\u00e9veil du serveur\u2026 patiente jusqu\u2019\u00e0 1 minute.');
    opened = await new Promise(res => {
      const w = new WebSocket(wsUrl); let done = false; const L = (window.__wsLog = window.__wsLog || []), T0 = Date.now(); L.push('try ' + i + ' ' + wsUrl); w.addEventListener('error', () => L.push('error@' + (Date.now() - T0))); w.addEventListener('open', () => L.push('open@' + (Date.now() - T0)));
      const t = setTimeout(() => { if (!done) { done = true; try { w.close(); } catch (e) {} res(false); } }, 20000);
      w.onopen = () => { if (done) { try { w.close(); } catch (e) {} return; } done = true; clearTimeout(t); ws = w; res(true); };
      w.onclose = () => { L.push('close@' + (Date.now() - T0) + ' done=' + done); if (!done) { done = true; clearTimeout(t); res(false); } };
    });
    if (!opened) await new Promise(r => setTimeout(r, 3000));
  }
  if (!opened) return toast('Serveur injoignable. R\u00e9essaie dans une minute.');
  await micP;
  bind(ws);
  tx(first);
}
function reset() { window.NARR && NARR.stop(); peers.forEach(p => { p.pc.close(); p.el && p.el.remove(); }); peers.clear(); analysers.length = 0; me = null; S = null; PV = null; myVote = null; sess = null; reconnecting = false; }
function onMsg(m) {
  if (m.t === 'hello') {
    me = m.id; if (m.tok) sess = { code: m.code, id: m.id, tok: m.tok };
    if (m.resumed) { reconnecting = false; toast('Reconnect\u00e9 \u2713'); } else if (stream) watch(me, stream);
  }
  else if (m.t === 'pong') { /* battement de coeur */ }
  else if (m.t === 'closed') {                                    // le Chef a mis fin à la partie : tout le monde retourne à l'accueil
    leaving = true; reconnecting = false; sess = null;
    try { ws.close(); } catch (e) {}
    reset(); home(); toast(m.m || 'La partie est terminée.');
  }
  else if (m.t === 'err') {
    toast(m.m);
    if (m.fatal) { reconnecting = false; sess = null; reset(); home(); }
    else if (!S) ws.close();
  }
  else if (m.t === 'state') {
    const prevS = S; S = m.s; PV = m.p;
    try { window.FX && FX.onState(prevS, S, me); } catch (e) { console.error(e); }
    try { window.CHAT && CHAT.onState(S, me, PV, tx); } catch (e) { console.error(e); }       // débat écrit (humains + robots)
    try { window.NARR && NARR.onState(prevS, S, me, ROLES); } catch (e) { console.error(e); }       // le Narrateur (voix française + sous-titres)
    if (!S.voted.includes(me)) myVote = null;
    const k = PV && PV.act ? PV.act.kind : null;
    if (k !== selFor) { sel = []; selFor = k; }          // sélection multiple (Cupidon, Flûtiste, Bouc) remise à zéro à chaque nouvelle étape
    if (k !== 'sorciere') poison = false;
    try { syncPeers(); } catch (e) { console.error(e); }      // une erreur vocale ne doit JAMAIS empecher l'affichage de l'etat du jeu
    while (pendSig.length) { const x = pendSig.shift(); onSig(x[0], x[1]); }
    try { applyAudio(); } catch (e) { console.error(e); }
    render();
  } else if (m.t === 'sig') onSig(m.from, m.data);
}

/* ---------- VOCAL (WebRTC maillage) ---------- */
function syncPeers() {
  const ids = S.players.filter(p => !p.left && !p.bot).map(p => p.id).filter(i => i !== me);   // les robots n'ont pas de micro : aucune connexion vocale à ouvrir
  ids.forEach(id => peers.has(id) || mkPeer(id));
  [...peers.keys()].forEach(id => { if (!ids.includes(id)) { const p = peers.get(id); p.pc.close(); p.el && p.el.remove(); peers.delete(id); } });
}
const pendSig = [];
const txq = o => { try { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); } catch (e) {} };   // envoi silencieux (pas de message d'erreur a l'ecran)
const ICE = () => ({ iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }].concat(Array.isArray(window.LOUP_TURN) ? window.LOUP_TURN : []) });
async function offer(id, p, restart) {
  const pc = p.pc;
  try { await pc.setLocalDescription(await pc.createOffer(restart ? { iceRestart: true } : undefined)); txq({ t: 'sig', to: id, data: { d: pc.localDescription } }); }
  catch (e) { p.log.push('offer-err ' + e.message); }
}
function mkPeer(id) {
  const pc = new RTCPeerConnection(ICE()), p = { pc, q: [], el: null, t0: Date.now(), log: [], tries: 0, ok: null };
  pc.onconnectionstatechange = () => p.log.push(pc.connectionState + '@' + (Date.now() - p.t0));
  p.wd = setInterval(() => {                       // surveillance : une liaison vocale qui ne s'etablit pas est relancee automatiquement
    if (peers.get(id) !== p) return clearInterval(p.wd);
    if (pc.connectionState === 'connected') { if (p.ok == null) p.ok = Date.now() - p.t0; return; }
    const age = Date.now() - p.t0; if (p.tries >= 4 || age < 15000 * (Math.pow(2, p.tries + 1) - 1)) return;   // relances espacees : 15 s, 45 s, 105 s, 225 s
    p.tries++; p.log.push('relance#' + p.tries + '@' + age);
    if (me > id) offer(id, p, true); else txq({ t: 'sig', to: id, data: { nudge: 1 } });
  }, 2000);
  peers.set(id, p);
  if (stream) stream.getTracks().forEach(t => pc.addTrack(t, stream)); else pc.addTransceiver('audio', { direction: 'recvonly' });
  pc.onicecandidate = e => e.candidate && tx({ t: 'sig', to: id, data: { c: e.candidate } });
  pc.ontrack = e => {
    if (p.el) return;
    const a = document.createElement('audio'); a.autoplay = true; a.srcObject = e.streams[0];
    a.muted = !rules().hear(id); document.body.appendChild(a); p.el = a; watch(id, e.streams[0]);
  };
  if (me > id) pc.onnegotiationneeded = async () => {
    await pc.setLocalDescription(await pc.createOffer());
    tx({ t: 'sig', to: id, data: { d: pc.localDescription } });
  };
}
async function onSig(from, data) {
  if (!S) { pendSig.push([from, data]); return; }                // signal recu avant le 1er etat de jeu : on le garde au lieu de le perdre
  if (data.nudge) { if (!peers.has(from)) mkPeer(from); if (me > from) offer(from, peers.get(from), true); return; }
  if (!S) return;
  if (!peers.has(from)) mkPeer(from);
  const p = peers.get(from), pc = p.pc;
  if (data.d) {
    try { await pc.setRemoteDescription(data.d); } catch (e) { p.log.push('remote-err ' + e.message); return; }
    p.q.splice(0).forEach(c => pc.addIceCandidate(c).catch(() => {}));
    if (data.d.type === 'offer') { await pc.setLocalDescription(await pc.createAnswer()); tx({ t: 'sig', to: from, data: { d: pc.localDescription } }); }
  } else if (data.c) pc.remoteDescription ? pc.addIceCandidate(data.c).catch(() => {}) : p.q.push(data.c);
}
// Qui peut parler / qui j'entends, selon la phase et mon rôle
function rules() {
  const all = { talk: true, hear: () => true };
  if (!S) return all;
  if (S.phase === 'play') return { talk: S.speaker === me, hear: () => true };
  if (S.phase !== 'game' || !PV) return all;
  const g = S.g, al = PV.alive;
  if (g.step === 'night') {
    const w = PV.wolves || [], sib = PV.siblings || [], k = PV.act && PV.act.kind;
    return { talk: al && (k === 'loups' || k === 'fratrie'), hear: id => al && ((k === 'loups' && w.includes(id)) || (k === 'fratrie' && sib.includes(id))) };
  }
  if (g.step === 'talk') return { talk: al && !PV.muted && S.speaker === me, hear: () => true };
  if (g.step === 'defense') return { talk: al && !PV.muted && S.speaker === me, hear: () => true };   // seul l'accusé en cours de défense parle
  if (g.step === 'dayvote') return { talk: OPEN_MIC_VOTE && al && !PV.muted, hear: () => true };
  if (['hunter', 'succ', 'bouc', 'servante', 'tiebreak'].includes(g.step)) return { talk: false, hear: () => true };
  return all;
}
function applyAudio() {
  if (!S) return;
  const r = rules();
  if (stream) stream.getAudioTracks().forEach(t => t.enabled = !muted && r.talk);
  peers.forEach((p, id) => { if (p.el) p.el.muted = !r.hear(id); });
}
function watch(id, st) {
  if (!ac) return;
  try { const an = ac.createAnalyser(); an.fftSize = 256; an.pid = id; an.buf = new Uint8Array(an.frequencyBinCount); ac.createMediaStreamSource(st).connect(an); analysers.push(an); } catch (e) {}
}
setInterval(() => {
  if (!S) return;
  const r = rules(), on = new Set();
  analysers.forEach(an => { an.getByteFrequencyData(an.buf); const v = an.buf.reduce((a, b) => a + b, 0) / an.buf.length; if (v > 12 && (an.pid === me || r.hear(an.pid))) on.add(an.pid); });
  document.querySelectorAll('[data-pid]').forEach(el => el.classList.toggle('speaking', on.has(el.dataset.pid)));
}, 130);

/* ---------- RENDU ---------- */
const nameOf = id => (S.players.find(p => p.id === id) || {}).name || '?';
const isAlive = id => !S.g || S.g.alive[id];
const total = () => Object.values(S.roles).reduce((a, b) => a + b, 0);
function subOf(p) {
  const g = S.g; let sub = '';
  if (g) { const rv = g.rev[p.id]; sub = !g.alive[p.id] ? `☠️ ${rv ? roleInfo(rv).icon + ' ' + roleInfo(rv).name : 'Mort'}` : (S.chief === p.id ? '👑 Chef' : (g.idiot[p.id] ? '🤡 sans vote' : (g.muted === p.id ? '🤐 muet' : ''))); if (g.winner && g.alive[p.id] && rv) sub = roleInfo(rv).icon + ' ' + roleInfo(rv).name; }
  else sub = S.chief === p.id ? '👑 Chef du village' : S.host === p.id ? 'Hôte' : '';
  if (g && g.step === 'talk' && g.alive[p.id]) { const t = S.speaker === p.id ? '🎙️ parle' : ((S.spoke || []).includes(p.id) ? '✔ a parlé' : ''); if (t) sub = sub ? sub + ' · ' + t : t; }   // débat tour à tour
  if (p.off && !p.left && !p.bot) sub = (sub ? sub + ' · ' : '') + '📵 hors ligne';
  return sub;
}
function card(p, cls = '', act = '') {
  const g = S.g, sub = subOf(p);
  const dead = g && !g.alive[p.id];
  return `<div class="pl ${cls} ${dead ? 'dead' : ''} ${S.chief === p.id ? 'chief' : ''} ${p.id === me ? 'me' : ''} ${S.voted.includes(p.id) && S.phase === 'vote' ? 'voted' : ''} ${g && g.dv.includes(p.id) && g.step === 'dayvote' ? 'voted' : ''}" data-pid="${p.id}" ${act}>
  <div class="av">${esc((p.name[0] || '?').toUpperCase())}</div><b>${p.bot ? '🤖 ' : ''}${esc(p.name)}${p.id === me ? ' (toi)' : ''}</b><i>${p.bot && !sub ? 'Robot' : sub}</i>${S.phase === 'lobby' && S.host === me && p.bot ? `<button class="botx" data-act="rmbot" data-id="${p.id}" title="Retirer ce robot">✕</button>` : ''}</div>`;
}
/* Qui peut terminer la partie ? Le Chef (s'il est humain et présent), sinon l'hôte. */
const bossId = () => { const c = S.players.find(p => p.id === S.chief); return (c && !c.bot && !c.left) ? c.id : S.host; };
const head = () => {
  const off = S.players.filter(p => p.off && !p.left && !p.bot), boss = S.phase !== 'lobby' && bossId() === me;
  return `<header><div class="logo"><img src="img/favicon.png" alt="">Loup-Garou</div>
  <div class="code" data-act="copy" title="Copier le code">Salle <b>${S.code}</b></div>
  <button class="ghost" data-act="mute">${muted ? '🔇 Micro coupé' : '🎙️ Micro actif'}</button>
  <button class="ghost" data-act="sound">${window.FX && FX.enabled ? '🔊 Son' : '🔈 Son coupé'}</button>
  <button class="ghost" data-act="narr" title="Voix du narrateur (français)">${window.NARR && NARR.enabled ? '📖 Narrateur' : '📕 Narrateur coupé'}</button>
  ${boss ? `<button class="ghost danger ${off.length ? 'warn' : ''}" data-act="endparty" title="Réservé au Chef : ferme la partie pour tous les joueurs">🚪 Terminer la partie${off.length ? ' · ⚠️ ' + off.length + ' hors ligne' : ''}</button>` : ''}
  <button class="ghost" data-act="leave">Quitter</button></header>`;
};
/* Hors salle d'attente, la liste des joueurs devient la scène du feu de camp (camp.js). Dans game(), la liste demandée est captuée puis affichée en haut. */
let CAPON = false, CAP = null;
const list = (ps, cls, mk) => CAPON ? (CAP = { ps, cls, mk }, '') : (S.phase === 'lobby' ? `<div class="players">${ps.map(p => card(p, cls, mk(p))).join('')}</div>` : circle(ps, cls, mk));
const gact = (extra) => `data-act="g" ${extra}`;

/* Met à jour le DOM sans le remplacer : les boutons déjà affichés restent les mêmes nœuds, donc un clic en cours
   (appui → relâchement) n'est plus perdu quand un message du serveur déclenche un nouveau rendu. */
const KEYATTR = ['data-act', 'data-k', 'data-id', 'data-d', 'data-idx', 'data-card', 'data-pid'];
const sameKey = (x, y) => KEYATTR.every(k => x.getAttribute(k) === y.getAttribute(k));
function syncDOM(a, b) {
  const bc = b.childNodes;
  for (let i = 0; i < bc.length; i++) {
    const x = a.childNodes[i], y = bc[i];
    if (!x) { a.appendChild(document.importNode(y, true)); continue; }
    if (x.nodeType !== y.nodeType || x.nodeName !== y.nodeName || (x.nodeType === 1 && !sameKey(x, y))) { a.replaceChild(document.importNode(y, true), x); continue; }
    if (x.nodeType !== 1) { if (x.nodeValue !== y.nodeValue) x.nodeValue = y.nodeValue; continue; }
    for (const at of [...x.attributes]) if (!y.hasAttribute(at.name)) x.removeAttribute(at.name);
    for (const at of [...y.attributes]) if (x.getAttribute(at.name) !== at.value) x.setAttribute(at.name, at.value);
    syncDOM(x, y);
  }
  while (a.childNodes.length > bc.length) a.removeChild(a.lastChild);
}
function patchDOM(root, html) { const t = document.createElement('template'); t.innerHTML = html; syncDOM(root, t.content); }

function render() {
  if (!S) return home();
  document.body.classList.toggle('night', S.phase === 'game' && (S.g.step === 'night' || !!(window.FX && FX.holdNight)));
  document.body.classList.toggle('day', S.phase === 'game' && S.g.step !== 'night' && !(window.FX && FX.holdNight));
  let h = head();
  const P = S.players;
  if (S.phase === 'lobby') {
    const mine = S.host === me, free = S.size - P.length;
    const empty = Array.from({ length: free }, () => `<div class="pl empty${mine ? ' canbot' : ''}"><div class="av">?</div><b>En attente…</b>${mine ? '<button class="botbtn" data-act="addbot">🤖 Ajouter un robot</button>' : '<i></i>'}</div>`).join('');
    h += `<div class="panel"><h2>Salle d'attente</h2><p class="hint">${P.length} / ${S.size} joueurs. Partage le code <b>${S.code}</b>. Quand la salle est pleine, vous choisirez les rôles.</p>
    <div class="players">${P.map(p => card(p)).join('')}${empty}</div>${mine && free > 1 ? '<div class="row"><button class="ghost" data-act="fillbots">🤖 Remplir toutes les places avec des robots</button></div>' : ''}</div>`;
  } else if (S.phase === 'roles') {
    const t = total(), isHost = S.host === me;
    const grp = c => `<div class="camp ${c}">${{ village: '🏘️ VILLAGE', loups: '🐺 LOUPS', solo: '✨ SOLITAIRES' }[c]}</div><div class="roles">${ROLES.filter(r => r.camp === c).map(r => {
      const n = S.roles[r.id] || 0;
      return `<div class="role ${n ? 'on' : ''}" tabindex="0">${tipOf(r)}<span class="ic">${r.icon}</span><span class="nm">${esc(r.name)}${POW[r.id] ? '' : ' <small>(joue comme un simple ' + (r.camp === 'loups' ? 'loup' : 'villageois') + ')</small>'}</span>
      <span class="ct"><button data-act="role" data-id="${r.id}" data-d="-1">−</button><span>${n}</span><button data-act="role" data-id="${r.id}" data-d="1">+</button></span></div>`;
    }).join('')}</div>`;
    h += `<div class="panel"><h2>Choix des rôles</h2><p class="hint">Parlez à voix haute ! Tout le monde peut ajouter ou retirer des rôles. Il faut exactement ${S.need} rôles.</p>${list(P, '', () => '')}</div>
    <div class="panel">${grp('loups')}${grp('village')}${grp('solo')}</div>
    <div class="bar"><span class="count ${t === S.need ? 'ok' : ''}">${t} / ${S.need} rôles</span>
    ${isHost ? `<button data-act="lock" ${t === S.need ? '' : 'disabled'}>Valider les rôles → élire le chef</button>` : `<span class="hint" style="margin:0">L'hôte (${esc(nameOf(S.host))}) valide les rôles.</span>`}</div>`;
  } else if (S.phase === 'vote') {
    const cands = P.filter(p => S.cands.includes(p.id));
    const tie = S.round > 0 ? `<p class="tie">⚖️ Égalité ! Revote entre : ${cands.map(p => esc(p.name)).join(', ')}</p>` : '';
    h += `<div class="panel"><h2>👑 Élection du Chef</h2><p class="hint">Discutez à voix haute, puis chacun choisit dans la liste qui sera le chef.</p>${tie}
    ${list(cands, 'pick ' , p => myVote ? '' : `data-act="vote" data-id="${p.id}"`).replace(/class="pl pick/g, 'class="pl pick')}
    <p class="hint" style="margin-top:14px">${S.voted.length} / ${P.length} ont voté ${myVote ? '· ton vote est enregistré' : ''}</p></div>`;
  } else if (S.phase === 'play') {
    const isChief = S.chief === me;
    const chips = Object.entries(S.roles).map(([id, n]) => `<span class="chip" tabindex="0">${tipOf(roleInfo(id))}${roleInfo(id).icon} ${esc(roleInfo(id).name)} × ${n}</span>`).join('');
    h += `<div class="banner">👑 ${esc(nameOf(S.chief))} est le Chef du village</div>
    <div class="speakerbox">${S.speaker ? `🎙️ <b>${esc(nameOf(S.speaker))}</b> a la parole` : 'Silence dans le village…'}</div>
    <div class="panel"><h2>${isChief ? 'Donne la parole' : 'Avant la nuit'}</h2><p class="hint">${isChief ? 'Clique sur un joueur : seul son micro sera ouvert.' : 'Seul le joueur désigné par le chef peut parler.'}</p>
    ${list(P, isChief ? 'pick' : '', p => isChief ? `data-act="speak" data-id="${p.id}"` : '')}
    ${isChief ? `<button class="wide ghost" data-act="speak" data-id="">🤫 Couper la parole à tous</button>` : ''}</div>
    <div class="panel"><h3 style="color:#ff4b57">Rôles de la partie</h3><div class="chips">${chips}</div>
    ${S.host === me ? `<button class="wide" data-act="start">🌙 Distribuer les rôles et lancer la nuit</button><button class="wide ghost" data-act="restart">↺ Recommencer (rôles + chef)</button>` : `<p class="hint" style="margin-top:12px">L'hôte lancera la partie.</p>`}</div>`;
  } else if (window.FX && FX.holdNight && S.g && S.g.step !== 'night' && S.g.step !== 'end') {
    /* La nuit est finie côté serveur, mais le soleil ne se lève qu'après le dernier rôle : on garde l'écran de nuit jusque-là */
    h += circle(P, '', () => '') + `<div class="panel nightp"><h2>🌙 La nuit s'achève…</h2><p class="hint">Les derniers rôles se rendorment. Le soleil va se lever.</p></div>`;
  } else h += game();
  patchDOM(app, h);
}

/* ---------- PARTIE ---------- */
function roleCard() {
  if (!PV) return '';
  const r = roleInfo(PV.role), notes = [];
  if (PV.wolves) notes.push(`🐺 Ta meute : ${PV.wolves.filter(i => i !== me).map(i => esc(nameOf(i))).join(', ') || 'tu es seul'}`);
  if (PV.lover) notes.push(`💘 Tu es amoureux de ${esc(nameOf(PV.lover))}`);
  (PV.notes || []).forEach(n => notes.push(esc(n)));
  if (PV.siblings && PV.siblings.length) notes.push(`${PV.role === 'soeur' ? '👭 Ta sœur' : '👬 Tes frères'} : ${PV.siblings.map(i => esc(nameOf(i))).join(', ')}`);
  if (PV.seen) notes.push(`🔮 Dernière vision : ${esc(nameOf(PV.seen.id))} est ${roleInfo(PV.seen.role).icon} ${esc(roleInfo(PV.seen.role).name)}`);
  if (PV.fox) notes.push(`🦊 Dernier flair : ${esc(nameOf(PV.fox.id))} et ses voisins — ${PV.fox.ok ? 'il y a au moins un loup parmi eux !' : 'aucun loup.'}`);
  if (PV.model) notes.push(`🧒 Ton modèle : ${esc(nameOf(PV.model))}`);
  if (PV.ench) notes.push(PV.role === 'flutiste' ? `🎶 Enchantés vivants : ${PV.ench.map(i => esc(nameOf(i))).join(', ') || 'personne'}` : `🎶 Tu es enchanté par le Joueur de Flûte ! Autres enchantés : ${PV.ench.map(i => esc(nameOf(i))).join(', ') || 'aucun'}`);
  if (PV.cards) notes.push(`🎪 Cartes restantes : ${PV.cards.length ? PV.cards.map(c => roleInfo(c).icon + ' ' + esc(roleInfo(c).name)).join(', ') : 'aucune'}`);
  if (PV.spying) notes.push('👁️ Tu espionnes les loups cette nuit…');
  const pw = POW[r.id] || 'Pouvoir non automatisé : tu joues comme un simple ' + (r.camp === 'loups' ? 'loup.' : 'villageois.');
  const mutedNote = PV.muted ? '<p class="note">🤐 Le Loup Noir t\'a réduit au silence : tu ne peux ni parler ni te défendre, et si tu es le plus voté tu es éliminé directement.</p>' : '';
  return `<div class="rolecard ${r.camp}"><span class="big">${r.icon}</span><div><h3>${esc(r.name)}${PV.alive ? '' : ' ☠️'}</h3><p>${pw}</p>${mutedNote}${notes.map(n => `<p class="note">${n}</p>`).join('')}</div></div>`;
}
function game() {
  CAPON = true; CAP = null; let html = '';
  try { html = game0(); } finally { CAPON = false; }
  const sp = CAP || { ps: [], cls: '', mk: () => '' }; CAP = null;
  return circle(sp.ps, sp.cls, sp.mk) + html;
}
function game0() {
  const g = S.g, P = S.players, A = P.filter(p => g.alive[p.id]), a = PV && PV.act, isChief = S.chief === me;
  const others = A.filter(p => p.id !== me);
  const ri = id => { const r = roleInfo(id); return r.icon + ' ' + esc(r.name); };
  const wait = t => `<p class="hint">${t}</p>`;
  const nm = id => esc(nameOf(id));
  let h = roleCard();
  const log = `<div class="log">${g.log.map(l => `<p>${esc(l)}</p>`).join('')}</div>`;
  // liste à sélection multiple (Cupidon, Flûtiste, Bouc) : clic = coche / décoche
  const sc = (cands, max) => list(cands, p => 'pick ' + (sel.includes(p.id) ? 'sel' : ''), p => gact(`data-k="sel" data-max="${max}" data-id="${p.id}"`));
  const pick = (cands, k) => list(cands, 'pick', p => gact(`data-k="${k}" data-id="${p.id}"`));
  const juge = PV && PV.canSecond ? `<button class="ghost" ${gact('data-k="second"')}>⚖️ Exiger un second vote (1 seule fois)</button>` : (PV && PV.jugeReq ? '<p class="hint">⚖️ Tu as exigé un second vote après celui-ci.</p>' : '');

  if (g.step === 'end') {
    const t = {
      village: '🏘️ Le village a gagné !', loups: '🐺 Les loups ont gagné !', amoureux: '💘 Les amoureux ont gagné !',
      'loup-blanc': '🤍 Le Loup Blanc a gagné, seul contre tous !', flutiste: '🎶 Le Joueur de Flûte a enchanté tout le village !',
      ange: '😇 L\'Ange a gagné : il a été éliminé dès le premier tour !', nul: 'Personne ne survit…'
    }[g.winner] || 'Fin de partie';
    return h + `<div class="banner big">${t}</div>${log}<div class="panel"><h2>Les rôles</h2>${list(P, '', () => '')}${S.host === me ? '<button class="wide" data-act="restart">↺ Nouvelle partie</button>' : '<p class="hint">L\'hôte peut relancer une partie.</p>'}</div>`;
  }

  /* ---- étapes en attente d\'un joueur précis (jour ou nuit) ---- */
  const panel = (title, body) => h + `<div class="panel"><h2>${title}</h2>${body}</div>` + log;
  if (g.step === 'hunter') return panel('🏹 Le Chasseur tombe…', a ? wait('Dernier tir ! Choisis qui t\'accompagne dans la tombe :') + pick(A, 'hunt') : wait('Le Chasseur choisit sa cible… le village retient son souffle.'));
  if (g.step === 'succ') return panel('👑 Le Chef est mort', a ? wait('Tu meurs : désigne ton successeur comme Chef du village.') + pick(others, 'succ') : wait('Le Chef désigne son successeur…'));
  if (g.step === 'bouc') return panel('🐐 Le Bouc Émissaire paie pour tous', a
    ? wait(`Choisis ceux qui auront le droit de voter demain (${sel.length} choisi${sel.length > 1 ? 's' : ''}).`) + sc(A, 99) + `<button class="wide" ${gact('data-k="boucok"')}>Valider</button>`
    : wait('Le Bouc désigne ceux qui pourront voter demain…'));
  if (g.step === 'servante') return panel('🧹 La Servante Dévouée', a
    ? wait(`<b>${nm(a.victim)}</b> va être éliminé. Veux-tu prendre son rôle en secret avant qu\'il soit révélé ?`) + `<div class="row"><button ${gact('data-k="servtake"')}>Prendre son rôle</button><button class="ghost" ${gact('data-k="servno"')}>Non merci</button></div>`
    : wait('Quelqu\'un va être éliminé… le village attend.'));
  if (g.step === 'defense') {
    const d = g.def || {}, cur = d.cur, mine = cur === me, names = (g.tied || []).map(nm).join(', ');
    const next = (d.queue || []).length ? `Ensuite : ${d.queue.map(nm).join(', ')}.` : '';
    h += `<div class="banner">🗣️ Défense — ${(g.tied || []).length > 1 ? 'égalité entre ' + names : nm((g.tied || [])[0] || '')}</div>`;
    return panel('🗣️ La parole à la défense', `<div class="speakerbox">🎙️ <b>${cur ? nm(cur) : '…'}</b> se défend</div>`
      + wait(`${next} Après la défense, le village revote : ${d.locked ? 'uniquement entre les ex-æquo' : 'n\'importe quel joueur peut être voté'}. Un joueur qui s\'est déjà défendu ne se défend plus.`)
      + (mine ? `<button class="wide" ${gact('data-k="enddef"')}>✅ J'ai fini ma défense</button>` : (a ? `<button class="wide ghost" ${gact('data-k="enddef"')}>⏭️ Passer (Chef)</button>` : '')));
  }
  if (g.step === 'tiebreak') return panel('⚖️ Égalité !', a
    ? wait('Tu es le Chef : tranche entre les ex-æquo, celui que tu choisis est éliminé.') + pick(P.filter(p => a.tied.includes(p.id)), 'tie')
    : wait('Le Chef tranche entre les ex-æquo…'));

  /* ---- Nuit ---- */
  if (g.step === 'night') {
    let b = '';
    if (!a) {
      b = wait(PV && PV.alive ? 'Le village dort… ferme les yeux et attends.' : 'Tu observes en silence.');
      if (PV && PV.canSpy) b += `<button class="wide ghost" ${gact('data-k="spy"')}>👁️ Entrouvrir les yeux et espionner les loups (risqué)</button>`;
    } else switch (a.kind) {
      case 'voleur':
        b = wait('Voleur : voici les 2 cartes restées au centre. Échange ta carte contre l\'une d\'elles' + (a.forced ? ' (obligatoire : ce sont deux loups).' : ', ou garde la tienne.'))
          + `<div class="row">${a.cards.map((c, i) => `<button ${gact(`data-k="steal" data-idx="${i}"`)}>${ri(c)}</button>`).join('')}${a.forced ? '' : `<button class="ghost" ${gact('data-k="keep"')}>Garder ma carte</button>`}</div>`; break;
      case 'cupidon':
        b = wait(`Cupidon : choisis deux amoureux (${sel.length}/2).`) + sc(A, 2) + `<button class="wide" ${gact('data-k="cupok"')} ${sel.length === 2 ? '' : 'disabled'}>💘 Lier ces deux joueurs</button>`; break;
      case 'fratrie':
        b = wait(`Vous vous reconnaissez : ${(PV.siblings || []).map(nm).join(', ')}. Vous pouvez chuchoter, puis confirmez.`) + (a.done ? wait('✔ En attente des autres…') : `<button class="wide" ${gact('data-k="fratok"')}>👍 Je les ai reconnus</button>`); break;
      case 'enfant':
        b = wait('Enfant Sauvage : choisis ton modèle. S\'il meurt, tu deviens un loup.') + pick(others, 'child'); break;
      case 'comedien':
        b = wait('Comédien : choisis le pouvoir que tu joues cette nuit (chaque carte une seule fois).')
          + `<div class="row">${a.cards.map(c => `<button ${gact(`data-k="com" data-card="${c}"`)}>${ri(c)}</button>`).join('')}<button class="ghost" ${gact('data-k="compass"')}>Ne rien jouer</button></div>`; break;
      case 'salvateur':
        b = wait(`Salvateur : qui protèges-tu cette nuit ?${a.last ? ' (pas la même personne que la nuit dernière)' : ''}`) + list(A, 'pick', p => p.id === a.last ? '' : gact(`data-k="salv" data-id="${p.id}"`)); break;
      case 'voyante':
        b = wait('Voyante : quel joueur veux-tu sonder ?') + pick(others, 'voy'); break;
      case 'loups':
        b = wait(`Loups : parlez-vous à voix basse, puis chacun désigne la victime. ${a.voted ? '✔ Ton vote : ' + (a.voted === 'none' ? 'personne' : nm(a.voted)) : ''}`)
          + pick(A.filter(p => !PV.wolves.includes(p.id)), 'wolf') + `<button class="wide ghost" ${gact('data-k="wolfnone"')}>Ne dévorer personne</button>`; break;
      case 'convert':
        b = wait(`Infect Père des Loups : la meute a choisi <b>${nm(a.victim)}</b>. L'infecter (il survit et devient loup, avec son pouvoir) ? (1 seule fois par partie)`)
          + (a.done ? wait('✔ Choix enregistré, en attente…') : `<div class="row"><button ${gact('data-k="conv"')}>🧟 Infecter</button><button class="ghost" ${gact('data-k="convpass"')}>Laisser mourir</button></div>`); break;
      case 'mute':
        b = wait('Loup Noir : une fois par partie, réduis un joueur au silence. Il ne pourra ni parler ni se défendre, et s\'il est le plus voté il sera éliminé directement.') + pick(A.filter(p => (a.cands || []).includes(p.id)), 'mute') + `<button class="wide ghost" ${gact('data-k="mutepass"')}>Pas cette nuit</button>`; break;
      case 'loupblanc':
        b = wait('Loup Blanc : veux-tu dévorer l\'un de tes frères loups cette nuit ?') + pick(A.filter(p => (PV.wolves || []).includes(p.id) && p.id !== me), 'lb') + `<button class="wide ghost" ${gact('data-k="lbpass"')}>Personne</button>`; break;
      case 'sorciere': {
        const vic = a.victim;
        b = wait(`Sorcière : ${vic ? `les loups ont attaqué <b>${nm(vic)}</b>.` : 'personne n\'est attaqué cette nuit.'} Potion de vie : ${a.heal ? '✔' : '✖ utilisée'} · Potion de mort : ${a.poison ? '✔' : '✖ utilisée'}`);
        if (poison && a.poison) b += wait('Choisis qui empoisonner :') + pick(others, 'pois');
        else b += `<div class="row">${a.heal && vic ? `<button ${gact('data-k="heal"')}>🧪 Sauver ${nm(vic)}</button>` : ''}${a.poison ? `<button ${gact('data-k="poisonmode"')}>☠️ Empoisonner…</button>` : ''}<button class="ghost" ${gact('data-k="done"')}>Terminer</button></div>`;
        break;
      }
      case 'corbeau':
        b = wait('Corbeau : désigne un joueur, il aura 2 voix contre lui au prochain vote.') + pick(others, 'crow') + `<button class="wide ghost" ${gact('data-k="crow" data-id="none"')}>Ne désigner personne</button>`; break;
      case 'renard':
        b = wait('Renard : flaire un joueur et ses deux voisins (y a-t-il un loup ?). Attention : sans loup, tu perds ton pouvoir.') + pick(others, 'fox'); break;
      case 'flute': {
        const n = Math.min(2, a.cands.length);
        b = wait(`Joueur de Flûte : enchante ${n} joueur${n > 1 ? 's' : ''} (${sel.length}/${n}).`) + sc(P.filter(p => a.cands.includes(p.id)), 2)
          + `<button class="wide" ${gact('data-k="fluteok"')} ${sel.length === n ? '' : 'disabled'}>🎶 Enchanter</button>`; break;
      }
      default: b = wait('…');
    }
    return h + `<div class="panel nightp"><h2>🌙 Nuit ${g.night}</h2>${b}</div>` + log;
  }

  /* ---- Jour ---- */
  if (g.step === 'talk') {
    /* Débat tour à tour : le Chef donne la parole, le joueur parle SEUL puis « passe », le Chef choisit le suivant, puis le vote. Le chat écrit reste ouvert à tous. */
    const sp = S.speaker, mineTurn = sp === me, todo = A.filter(p => g.muted !== p.id && !(S.spoke || []).includes(p.id));
    const canPick = isChief && !!(PV && PV.alive) && !sp;
    const sbox = sp ? `🎙️ <b>${nm(sp)}</b> a la parole — il parle seul` : (todo.length ? (canPick ? '👑 À toi de donner la parole' : `👑 ${nm(S.chief)} choisit qui parle ensuite…`) : '✅ Tout le monde a parlé');
    let hint;
    if (mineTurn) hint = 'C\'est ton tour : tu parles seul. Quand tu as fini, clique sur « Passe ».';
    else if (canPick) hint = todo.length ? `Clique sur le joueur qui parle ensuite (${todo.length} restant${todo.length > 1 ? 's' : ''}).` : 'Tout le monde a parlé : lance le vote !';
    else if (isChief && sp) hint = 'Si ça dure trop, tu peux couper la parole avec « Passe ».';
    else hint = sp ? 'Écoute : seul le joueur désigné parle (le chat reste ouvert à tous).' : 'Le Chef choisit qui parle ensuite (le chat reste ouvert à tous).';
    const lim = S.talkLimit || 0, nSpoke = (S.spoke || []).length, turnTxt = lim ? ` — premier jour : seulement ${lim} tours de parole (${Math.min(nSpoke + (sp ? 1 : 0), lim)}/${lim}), puis le vote` : '';
    h += `<div class="banner">☀️ Jour ${g.night} — 👑 ${nm(S.chief)} anime le débat${turnTxt}</div>${log}<div class="speakerbox">${sbox}</div>
    <div class="panel"><h2>Débat du village</h2><p class="hint">${hint}</p>
    ${list(P, canPick ? 'pick' : '', p => canPick && todo.some(t => t.id === p.id) ? `data-act="speak" data-id="${p.id}"` : '')}
    ${mineTurn ? '<button class="wide" data-act="pass">✋ Passe — j\'ai fini</button>' : ''}
    ${isChief ? `<div class="row">${sp && !mineTurn ? '<button class="ghost" data-act="pass">⏭️ Passe (couper la parole)</button>' : ''}<button ${(todo.length || sp) ? 'class="ghost"' : ''} data-act="tovote">⚖️ Passer au vote</button></div>` : ''}${juge}</div>`;
    return h;
  }
  const canVote = !!(a && a.kind === 'dayvote');
  const vcands = A.filter(p => p.id !== me && (!g.rv || g.rv.includes(p.id)));
  const vtitle = g.rv ? `🔒 VOTE VERROUILLÉ — uniquement entre ${g.rv.map(nm).join(', ')}` : (g.vround ? '🗳️ REVOTE — tout le monde peut être voté' : `${g.second ? 'SECOND VOTE — ' : ''}Vote du village`);
  h += `<div class="banner ${g.rv ? 'lockb' : ''}">⚖️ ${vtitle}</div>${log}<div class="panel"><h2>Qui doit être éliminé ?</h2>
    <p class="hint">Discutez librement, puis votez. ${canVote && a.voted ? '✔ Ton vote : ' + nm(a.voted) : (canVote ? '' : (PV && PV.alive ? 'Tu ne peux pas voter.' : 'Tu es mort : tu observes.'))} · ${g.dv.length} / ${A.filter(p => !g.noVote[p.id]).length} votes</p>
    ${list(vcands, canVote ? 'pick' : '', p => canVote ? gact(`data-k="dv" data-id="${p.id}"`) : '')}${juge}</div>`;
  return h;
}

/* ---------- ÉVÉNEMENTS ---------- */
app.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act, id = el.dataset.id; (window.__clk = window.__clk || []).push(a + '@' + (Date.now() - performance.timeOrigin | 0));
  if (a === 'create') start({ t: 'create', name: $('#name').value, size: $('#size').value });
  else if (a === 'join') { const c = $('#code').value.trim(); if (c.length < 4) return toast('Entre le code à 4 lettres.'); start({ t: 'join', name: $('#name').value, code: c }); }
  else if (a === 'role') tx({ t: 'role', id, d: +el.dataset.d });
  else if (a === 'lock') tx({ t: 'lock' });
  else if (a === 'addbot') tx({ t: 'addbot' });
  else if (a === 'fillbots') tx({ t: 'fillbots' });
  else if (a === 'rmbot') tx({ t: 'rmbot', id });
  else if (a === 'vote') { myVote = id; tx({ t: 'vote', target: id }); window.FX && FX.vote(); render(); }
  else if (a === 'speak') tx({ t: 'speak', id });
  else if (a === 'pass') tx({ t: 'pass' });
  else if (a === 'start') tx({ t: 'start' });
  else if (a === 'tovote') tx({ t: 'tovote' });
  else if (a === 'restart') tx({ t: 'restart' });
  else if (a === 'mute') { muted = !muted; applyAudio(); render(); }
  else if (a === 'sound') { FX.init(); FX.toggle(); if (FX.enabled) FX.click(); render(); }
  else if (a === 'narr') { NARR.init(); NARR.toggle(); render(); }
  else if (a === 'copy') { navigator.clipboard && navigator.clipboard.writeText(S.code); toast('Code copié : ' + S.code); }
  else if (a === 'endparty') { if (confirm('Terminer la partie pour TOUS les joueurs ? Tout le monde retournera à l\'accueil.')) tx({ t: 'endparty' }); }
  else if (a === 'leave') { leaving = true; sess = null; try { ws.send('{"t":"leave"}'); } catch (e) {} try { ws.close(); } catch (e) {} reset(); home(); }
  else if (a === 'g') {
    const k = el.dataset.k, T = o => tx({ t: 'act', ...o });
    if (k === 'sel') { const max = +el.dataset.max || 99; sel = sel.includes(id) ? sel.filter(x => x !== id) : [...sel, id].slice(-max); render(); }
    else if (k === 'cupok' || k === 'fluteok') T({ a: sel[0], b: sel[1] });
    else if (k === 'boucok') T({ ids: sel });
    else if (k === 'steal') T({ do: 'take', idx: +el.dataset.idx });
    else if (k === 'keep') T({ do: 'keep' });
    else if (k === 'fratok') T({ do: 'ok' });
    else if (k === 'com') T({ do: 'pick', card: el.dataset.card });
    else if (k === 'compass' || k === 'convpass' || k === 'lbpass' || k === 'mutepass') T({ do: 'pass' });
    else if (k === 'enddef') T({ do: 'enddef' });
    else if (k === 'wolfnone') T({ target: 'none' });
    else if (k === 'conv') T({ do: 'convert' });
    else if (k === 'heal') T({ do: 'heal' });
    else if (k === 'done') T({ do: 'done' });
    else if (k === 'poisonmode') { poison = true; render(); }
    else if (k === 'pois') { poison = false; T({ do: 'poison', target: id }); }
    else if (k === 'servtake') T({ do: 'take' });
    else if (k === 'servno') T({ do: 'no' });
    else if (k === 'second') T({ do: 'second' });
    else if (k === 'spy') T({ do: 'spy' });
    else T({ target: id });       // salv, voy, wolf, crow, fox, child, lb, hunt, succ, tie, dv…
  }
});
home();

/* Rythme de la nuit : on prévient le serveur tant que le Narrateur parle ou qu'une cinématique est à l'écran, pour que les robots et le lever du soleil attendent. */
let lastBusy = null;
setInterval(() => {
  if (!me || !ws || ws.readyState !== 1) { lastBusy = null; return; }
  const b = !!((window.NARR && NARR.busy && NARR.busy()) || (window.FX && FX.busy && FX.busy()));
  if (b !== lastBusy) { lastBusy = b; txq({ t: 'narr', busy: b }); }
}, 150);

/* Rafraîchir / fermer la page = quitter la partie tout de suite (plus de place fantôme : le Chef n'attend pas le délai de grâce).
   beforeunload ne se déclenche pas quand on change d'application sur téléphone : on ne sort donc que sur un vrai rafraîchissement / fermeture. */
const bye = () => { if (me && !leaving && ws && ws.readyState === 1) { leaving = true; try { ws.send('{"t":"leave"}'); } catch (e) {} } };
window.addEventListener('beforeunload', bye);
window.addEventListener('pagehide', e => { if (!e.persisted) bye(); });
