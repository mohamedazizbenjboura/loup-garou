'use strict';
/* =====================================================================
   TEST DU RYTHME : narration, nuits, lever du soleil — sur le VRAI serveur
   ---------------------------------------------------------------------
   Un « joueur humain » simule le navigateur : il applique le vrai script du Narrateur (public/narrator.js) avec des durées
   de parole réalistes, les cinématiques de fx.js, et signale au serveur { t:'narr', busy } comme le fait app.js.
   Les 7 autres joueurs sont de vrais robots du serveur (bots.js).
   Tout est accéléré d'un facteur K (PACE_SCALE = BOT_SPEED = K) : les rapports de durée restent ceux du jeu réel.

   Ce qu'on vérifie, sur plusieurs nuits dont la 2e nuit APRÈS UN MORT AU VOTE :
     1. aucun robot n'agit par-dessus la voix du Narrateur (silence avant chaque action)
     2. le Narrateur ne saute / ne bâcle AUCUNE phrase de réveil ou d'endormissement (rien d'abandonné car trop vieux)
     3. entre le dernier rôle et le lever du soleil : nuit encore ouverte (dawnWait), VRAI silence, puis seulement l'aube
     4. la 2e nuit (et les suivantes) se déroule avec le même rythme que la 1re (pas de décalage)
   Lancer :  node test_pace.js        (≈ 1 à 3 minutes)
   ===================================================================== */
const K = parseFloat(process.env.PACE_SCALE || '0.1');
process.env.PACE_SCALE = process.env.PACE_OFF ? '0' : String(K); process.env.BOT_SPEED = process.env.BOT_SPEED || String(K);   // PACE_OFF=1 : témoin négatif (ancien comportement) -> le test doit échouer
const WebSocket = require('ws'), fs = require('fs'), path = require('path');
const server = require('./server.js'), NARR = require('./public/narrator.js'), BOTS = require('./bots.js');
const ROLES = JSON.parse(fs.readFileSync(path.join(__dirname, 'public', 'roles.json'), 'utf8'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = []; let failed = 0;
function check(name, cond, extra) { results.push([name, !!cond]); if (!cond) failed++; console.log((cond ? '  ✓ ' : '  ✗ ') + name + (!cond && extra ? '  → ' + extra : '')); }

/* ---------- Navigateur simulé : Narrateur + cinématiques (mêmes durées que le vrai client, × K) ---------- */
function simBrowser(tx) {
  const B = { q: [], busy: false, hold: 0, dropped: [], said: 0, busyLog: [], last: null };
  const now = () => Date.now();
  const holdFor = ms => { B.hold = Math.max(B.hold, now() + ms * K); };
  const isBusy = () => B.busy || B.q.length > 0 || now() < B.hold;
  const speakMs = t => NARR.splitText(t).reduce((a, c) => a + c.length * 65 * K + 30, 0);     // ≈ 15 caractères par seconde, réel × K
  function pump() {
    if (B.busy) return;
    let it = B.q.shift();
    while (it && it.maxAge && now() - it.t > it.maxAge * K) { B.dropped.push(it); it = B.q.shift(); }
    if (!it) return;
    B.busy = true; B.said++;
    if (it.kind === 'dawn') holdFor(3300);
    setTimeout(() => { B.busy = false; setTimeout(pump, it.pause * K); }, speakMs(it.text));
  }
  B.onState = (prev, S) => {
    const items = NARR.script(prev, S, ROLES), g = S.g, pg = prev && prev.g;
    if (g) {
      const newNight = g.step === 'night' && (!pg || pg.step !== 'night' || pg.night !== g.night);
      const dawn = !!pg && pg.step === 'night' && g.step !== 'night' && g.step !== 'end';
      const died = pg ? Object.keys(g.alive).filter(i => pg.alive[i] && !g.alive[i]) : [];
      const dayDeath = died.length > 0 && !dawn; let nd = 0;
      if (dayDeath) { holdFor(2600); if (newNight) nd = 2900; }
      if (newNight) holdFor(nd + (g.night === 1 ? 5200 : 3600));
      if (g.step === 'defense' && !(pg && pg.step === 'defense' && pg.def && g.def && pg.def.cur === g.def.cur)) holdFor(2200);
      if (g.step === 'dayvote' && (!pg || pg.step !== 'dayvote' || pg.vround !== g.vround) && g.vround > 0) holdFor(2200);
    }
    if (items.length) {
      const t = now();
      if (items.some(it => it.kind === 'night')) { const keep = B.q.filter(x => !x.maxAge || !['log', 'step', 'vote', 'defense', 'ghost', 'sleep', 'wake'].includes(x.kind)); B.dropped.push(...B.q.filter(x => !keep.includes(x) && x.maxAge)); B.q.length = 0; B.q.push(...keep); }
      items.forEach(it => { it.t = t; B.q.push(it); });
      while (B.q.length > 14) { const k = B.q.findIndex(x => x.maxAge); if (k < 0) break; B.dropped.push(B.q.splice(k, 1)[0]); }
      pump();
    }
  };
  setInterval(() => {                                                         // comme app.js : on prévient le serveur quand l'état « occupé » change
    const b = isBusy();
    if (b !== B.last) { B.last = b; B.busyLog.push({ t: now(), busy: b }); tx({ t: 'narr', busy: b }); }
  }, 10).unref();
  /* depuis combien de temps le Narrateur est-il silencieux à l'instant t ? (-1 s'il parlait) */
  B.quietAt = t => { let last = null; for (const e of B.busyLog) { if (e.t <= t) last = e; else break; } if (!last) return 1e9; return last.busy ? -1 : t - last.t; };
  return B;
}

/* ---------- Un humain (navigateur simulé) + 7 robots du serveur ---------- */
async function playGame(maxNight) {
  const ws = new WebSocket('ws://127.0.0.1:' + server.address().port);
  await new Promise(r => ws.on('open', r));
  const H = { ws, id: null, code: null, S: null, P: null, mem: {}, states: [], lastKey: '', lastAt: 0, ended: false };
  const tx = o => { try { ws.send(JSON.stringify(o)); } catch (e) {} };
  H.tx = tx; H.br = simBrowser(tx);
  let prev = null;
  ws.on('message', raw => {
    const m = JSON.parse(raw);
    if (m.t === 'hello') { H.id = m.id; H.code = m.code; }
    else if (m.t === 'state') {
      const S = m.s, P = m.p, t = Date.now(); H.S = S; H.P = P;
      if (S.g) H.states.push({ t, night: S.g.night, step: S.g.step, awake: S.g.awake, dawnWait: !!S.g.dawnWait, mine: !!(P && P.act), alive: Object.values(S.g.alive).filter(Boolean).length, winner: S.g.winner });
      H.br.onState(prev, S); prev = S;
      if (S.phase === 'game' && S.g) {
        if (S.g.step === 'end') H.ended = true;
        const msg = BOTS.auto(S, P, H.id, H.mem);                              // l'humain joue avec la même logique que les robots, à sa vitesse
        if (msg) {
          const key = BOTS.actKey(S, P, H.id) + JSON.stringify(msg);
          if (key !== H.lastKey || Date.now() - H.lastAt > 2500) { H.lastKey = key; H.lastAt = Date.now(); setTimeout(() => tx(msg), Math.max(20, 1500 * K)); }
        }
      }
    }
  });
  tx({ t: 'create', name: 'Humain', size: 8 });
  while (!H.code) await sleep(20);
  tx({ t: 'fillbots' });
  while (!(H.S && H.S.phase === 'roles')) await sleep(20);
  for (const id of ['loup', 'loup', 'voyante', 'sorciere', 'salvateur', 'chasseur', 'villageois', 'villageois']) { tx({ t: 'role', id, d: 1 }); await sleep(15); }
  while (Object.values(H.S.roles).reduce((a, b) => a + b, 0) !== 8) await sleep(20);
  tx({ t: 'lock' });
  while (H.S.phase !== 'vote') await sleep(20);
  tx({ t: 'vote', target: H.id });
  while (H.S.phase !== 'play') await sleep(20);
  tx({ t: 'start' });
  const t0 = Date.now();
  while (Date.now() - t0 < 240000 && !H.ended && !(H.S.g && H.S.g.night >= maxNight && H.S.g.step === 'talk')) await sleep(100);
  H.tx({ t: 'endparty' }); await sleep(100);
  return H;
}

/* ---------- Analyse ---------- */
function analyse(H) {
  const st = H.states, br = H.br, out = { nights: new Set(), violations: [], dawns: [] };
  st.forEach(s => out.nights.add(s.night));
  // 1. actions des robots : à chaque changement de rôle éveillé / fin de nuit, le Narrateur était-il silencieux ?
  for (let i = 1; i < st.length; i++) {
    const a = st[i - 1], b = st[i];
    if (b.night !== a.night || b.step !== 'night' || a.step !== 'night') continue;
    if (b.awake === a.awake && b.dawnWait === a.dawnWait) continue;
    if (a.mine) continue;                                                      // c'est l'humain qui a joué : il va à sa vitesse, personne ne l'attend
    const q = br.quietAt(b.t - 5);
    if (q < 0.5 * 700 * K) out.violations.push(`nuit ${b.night} : action d'un robot (${a.awake}→${b.awake || 'fin'}) après seulement ${Math.round(q)} ms de silence (attendu ≥ ${Math.round(0.5 * 700 * K)})`);
  }
  // 3. dernier rôle → soleil
  for (let i = 1; i < st.length; i++) {
    if (st[i].dawnWait && !st[i - 1].dawnWait) {
      const w = st[i], j = st.findIndex((x, k) => k > i && !x.dawnWait && x.night === w.night && x.step !== 'night');
      if (j < 0) continue;
      out.dawns.push({ night: w.night, wait: st[j].t - w.t, quietBefore: br.quietAt(st[j].t - 5), humanLast: st[i - 1].mine });
    }
  }
  const lost = br.dropped.filter(x => ['sleep', 'ghost', 'wake', 'dawn', 'death'].includes(x.kind));
  return { out, lost };
}

(async () => {
  await new Promise(r => server.listen(0, r));
  console.log(`\n── Rythme de la nuit (K = ${K} : tout est ${Math.round(1 / K)}× plus rapide, mêmes proportions)`);
  let best = null;
  for (let tries = 0; tries < 3; tries++) {
    const H = await playGame(4), A = analyse(H);
    console.log(`   partie ${tries + 1} : nuits ${[...A.out.nights].join(',')}, ${H.states.length} états, ${A.out.dawns.length} lever(s) de soleil mesuré(s), fin=${H.ended ? 'oui' : 'non'}`);
    if (!best || A.out.dawns.length > best.A.out.dawns.length) best = { H, A };
    if (A.out.dawns.length >= 2 && A.out.dawns.some(d => d.night >= 2)) { best = { H, A }; break; }
  }
  const { H, A } = best, D = A.out.dawns;
  check('au moins 2 nuits complètes jouées (dont la nuit 2 après un mort au vote)', D.length >= 2 && D.some(d => d.night >= 2), [...A.out.nights].join(','));
  check('aucun robot n\'a agi par-dessus la voix du Narrateur', A.out.violations.length === 0, A.out.violations.slice(0, 4).join(' | '));
  check('aucune phrase de réveil / endormissement / aube abandonnée ou bâclée', A.lost.length === 0, A.lost.map(x => x.kind + ':' + x.text.slice(0, 30)).join(' | '));
  check('la nuit reste ouverte (dawnWait) après le dernier rôle : le soleil n\'est jamais dans le même état que la dernière action', D.length >= 1 && D.every(d => d.wait > 0));
  check('entre le dernier rôle et le soleil : au moins 1,5 s de jeu réel (× K)', D.length >= 1 && D.every(d => d.wait >= 1500 * K * 0.9), D.map(d => Math.round(d.wait)).join(','));
  check('le soleil ne se lève qu\'après un vrai silence du Narrateur (≥ 1,8 s réelles × K)', D.length >= 1 && D.every(d => d.quietBefore >= 1800 * K * 0.8), D.map(d => Math.round(d.quietBefore)).join(','));
  const w1 = D.find(d => d.night === 1), w2 = D.find(d => d.night === 2);
  if (w1 && w2) check('la nuit 2 a le même rythme que la nuit 1 (silence avant le soleil comparable, pas de décalage)', Math.abs(w2.quietBefore - w1.quietBefore) < 1800 * K * 1.5, `nuit1=${Math.round(w1.quietBefore)} ms, nuit2=${Math.round(w2.quietBefore)} ms`);
  console.log('   levers de soleil : ' + D.map(d => `nuit ${d.night} → attente ${Math.round(d.wait)} ms, silence ${Math.round(d.quietBefore)} ms`).join(' · '));
  console.log('   phrases dites par le Narrateur simulé : ' + H.br.said + ', abandonnées : ' + H.br.dropped.length + (H.br.dropped.length ? ' (' + [...new Set(H.br.dropped.map(x => x.kind))].join(',') + ')' : ''));
  console.log(`\n${failed ? '✗' : '✓'} rythme : ${results.length - failed} réussis, ${failed} échoués`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.log('ERREUR : ' + (e.stack || e.message)); process.exit(2); });
