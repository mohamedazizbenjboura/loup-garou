'use strict';
/* =====================================================================
   TEST DES ROBOTS — logique du débat, salle d'attente, et parties complètes
   Usage :  node test_bots.js            (défaut : 60 parties, 6 en parallèle)
            GAMES=200 PAR=8 node test_bots.js
   Chaque partie : 1 humain (client WebSocket automatique) + robots, composition aléatoire
   valide, tous les rôles couverts, tailles 4 à 18. Un robot qui bloque = échec.
   ===================================================================== */
process.env.BOT_SPEED = process.env.BOT_SPEED || '0.02';
process.env.GRACE_MS = '800';
const WebSocket = require('ws');
const E = require('./engine.js');
const B = require('./bots.js');
const server = require('./server.js');

let pass = 0, fail = 0; const fails = [];
const ok = (cond, msg) => { if (cond) pass++; else { fail++; fails.push(msg); console.log('   ✗ ' + msg); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------------------------------------------------------------- 1. LOGIQUE DU DÉBAT (unitaire) */
function fakeS(chat, over = {}) {
  const players = [{ id: 'a', name: 'Léa', bot: true }, { id: 'b', name: 'Hugo' }, { id: 'c', name: 'Inès' }, { id: 'd', name: 'Karim' }, { id: 'e', name: 'Nael' }];
  const alive = { a: true, b: true, c: true, d: true, e: true };
  return { phase: 'game', round: 0, voted: [], cands: [], chief: null, speaker: null, players, chat: chat.map((m, i) => ({ i: i + 1, n: 2, bot: false, ...m })), g: { night: 2, step: 'talk', alive, rev: {}, log: [], winner: null, dv: [], def: null, muted: null, awake: null, vround: 0, ...over } };
}
function unit() {
  console.log('\n▶ 1. Logique du débat (un robot « Léa » lit le chat)');
  const P0 = { role: 'villageois', alive: true, notes: [], act: null };

  let S = fakeS([{ id: 'c', name: 'Inès', text: 'Je trouve Hugo très suspect, il ment depuis le début.' }]), b = B.brain({}, 'a');
  B.learn(b, 'a', S, P0);
  ok((b.susp.b || 0) > 0, 'une accusation contre Hugo augmente sa suspicion');
  ok((b.accCount.b || 0) === 1, 'le robot compte les accusations contre Hugo');

  S = fakeS([{ id: 'c', name: 'Inès', text: 'Hugo est innocent, je lui fais confiance.' }]); b = B.brain({}, 'a'); B.learn(b, 'a', S, P0);
  ok((b.susp.b || 0) < 0, 'une défense (« innocent, confiance ») baisse la suspicion de Hugo');

  S = fakeS([{ id: 'c', name: 'Inès', text: "Hugo n'est pas un loup, j'en suis sûre." }]); b = B.brain({}, 'a'); B.learn(b, 'a', S, P0);
  ok((b.susp.b || 0) < 0, 'la négation (« n\'est pas un loup ») est comprise');

  S = fakeS([{ id: 'c', name: 'Inès', text: "Je suis la voyante, cette nuit j'ai vu que Karim est un loup !" }]); b = B.brain({}, 'a'); B.learn(b, 'a', S, P0);
  ok(b.claims.c === 'voyante', 'la prétention « je suis la voyante » est enregistrée');
  ok((b.susp.d || 0) >= 6, 'une voyante qui désigne Karim fait de lui le principal suspect (score ' + (b.susp.d || 0) + ')');
  let hit = 0; const Sv = { ...S, g: { ...S.g, step: 'dayvote' } };
  for (let i = 0; i < 200; i++) { const m = B.makeAct(b, 'a', Sv, { ...P0, act: { kind: 'dayvote', voted: null, rv: null } }, 'act:dayvote', {}); if (m && m.target === 'd') hit++; }
  ok(hit >= 190, 'le robot vote Karim après la révélation de la voyante (' + hit + '/200)');

  S = fakeS([{ id: 'd', name: 'Karim', text: 'Léa, tu es louche, je vote contre toi.' }]); b = B.brain({}, 'a'); B.learn(b, 'a', S, P0);
  ok(b.reply.length === 1 && b.reply[0].kind === 'accused' && b.reply[0].to === 'd', 'accusé nommément : le robot prépare une défense vers Karim');
  const rep = B.speak(b, 'a', S, { ...P0 });
  ok(typeof rep === 'string' && rep.includes('Karim'), 'la réponse s\'adresse à l\'accusateur : « ' + rep + ' »');

  S = fakeS([{ id: 'c', name: 'Inès', text: 'Léa, tu en penses quoi ?' }]); b = B.brain({}, 'a'); B.learn(b, 'a', S, P0);
  ok(b.reply.length === 1 && b.reply[0].kind === 'question', 'une question adressée au robot appelle une réponse');
  const rq = B.speak(b, 'a', S, P0);
  ok(typeof rq === 'string' && rq.includes('Inès'), 'réponse à la question : « ' + rq + ' »');

  // Un loup-robot ne vote jamais contre ses coéquipiers, même s'ils sont très accusés
  S = fakeS([{ id: 'c', name: 'Inès', text: 'Hugo est un loup, Hugo est louche, votons Hugo !' }, { id: 'd', name: 'Karim', text: 'Oui Hugo est suspect.' }]);
  const Pw = { role: 'loup', alive: true, notes: [], wolves: ['a', 'b'], act: { kind: 'dayvote', voted: null, rv: null } };
  b = B.brain({}, 'a'); B.learn(b, 'a', S, Pw); let mate = 0;
  for (let i = 0; i < 300; i++) { const m = B.makeAct(b, 'a', { ...S, g: { ...S.g, step: 'dayvote' } }, Pw, 'act:dayvote', {}); if (m && m.target === 'b') mate++; }
  ok(mate === 0, 'un loup-robot ne vote jamais contre son coéquipier (' + mate + '/300)');

  // Un amoureux ne vote jamais contre son partenaire
  const Pl = { role: 'villageois', alive: true, notes: [], lover: 'b', act: { kind: 'dayvote', voted: null, rv: null } };
  S = fakeS([{ id: 'c', name: 'Inès', text: 'Hugo est suspect, Hugo est un loup !' }]); b = B.brain({}, 'a'); B.learn(b, 'a', S, Pl); let lv = 0;
  for (let i = 0; i < 300; i++) { const m = B.makeAct(b, 'a', { ...S, g: { ...S.g, step: 'dayvote' } }, Pl, 'act:dayvote', {}); if (m && m.target === 'b') lv++; }
  ok(lv === 0, 'un amoureux ne vote jamais contre son partenaire (' + lv + '/300)');

  // La voyante-robot : après avoir vu un loup, elle le dénonce et le vote
  const Ps = { role: 'voyante', alive: true, notes: [], seen: { id: 'e', role: 'loup' }, act: null };
  S = fakeS([]); b = B.brain({}, 'a'); B.learn(b, 'a', S, Ps);
  const dn = B.speak(b, 'a', S, Ps);
  ok(typeof dn === 'string' && dn.includes('Nael') && /voyante/i.test(dn), 'la voyante-robot dénonce le loup qu\'elle a vu : « ' + dn + ' »');

  // Les robots ne trichent pas : un villageois-robot ne connaît pas les loups (aucun susp initial)
  b = B.brain({}, 'a'); B.learn(b, 'a', fakeS([]), P0);
  ok(Object.keys(b.susp).length === 0, 'un villageois-robot démarre sans aucune information sur les loups');
}

/* ---------------------------------------------------------------- client humain automatique */
let PORT;
function human(name) {
  return new Promise((res, rej) => {
    const ws = new WebSocket('ws://localhost:' + PORT);
    const c = { ws, id: null, code: null, S: null, P: null, mem: {}, errs: [], upd: 0, sent: new Set(), tx: m => ws.readyState === 1 && ws.send(JSON.stringify(m)) };
    ws.on('open', () => res(c)); ws.on('error', rej);
    ws.on('message', d => {
      const m = JSON.parse(d);
      if (m.t === 'hello') { c.id = m.id; c.code = m.code; }
      else if (m.t === 'state') { c.S = m.s; c.P = m.p; c.upd++; c.on && c.on(); }
      else if (m.t === 'err') c.errs.push(m.m);
    });
  });
}
async function until(c, cond, ms, what) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (c.S && cond(c.S, c.P)) return true; await sleep(15); }
  throw new Error('délai dépassé : ' + what + (c.S ? ' (phase ' + c.S.phase + (c.S.g ? '/' + c.S.g.step : '') + ')' : ''));
}

/* ---------------------------------------------------------------- 2. SALLE D'ATTENTE */
async function lobby() {
  console.log('\n▶ 2. Salle d\'attente : ajouter / retirer / remplir des robots');
  const h = await human('Aziz'); h.tx({ t: 'create', name: 'Aziz', size: 4 }); await until(h, s => s.phase === 'lobby', 3000, 'création');
  ok(h.S.players.length === 1, 'salle créée avec 1 joueur');
  h.tx({ t: 'addbot' }); await until(h, s => s.players.length === 2, 3000, 'addbot');
  const bot = h.S.players.find(p => p.bot);
  ok(!!bot && /\S/.test(bot.name), 'un robot a été ajouté avec un nom : ' + (bot && bot.name));
  const j = await human('Ami'); j.tx({ t: 'join', name: 'Ami', code: h.code }); await until(j, s => s.players.length === 3, 3000, 'join ami');
  j.tx({ t: 'addbot' }); await sleep(250);
  ok(h.S.players.length === 3, 'un joueur qui n\'est pas l\'hôte ne peut pas ajouter de robot');
  j.tx({ t: 'rmbot', id: bot.id }); await sleep(250);
  ok(h.S.players.some(p => p.id === bot.id), 'un joueur qui n\'est pas l\'hôte ne peut pas retirer un robot');
  h.tx({ t: 'rmbot', id: bot.id }); await until(h, s => !s.players.some(p => p.id === bot.id), 3000, 'rmbot');
  ok(h.S.players.length === 2 && h.S.phase === 'lobby', 'l\'hôte retire un robot');
  h.tx({ t: 'fillbots' }); await until(h, s => s.phase === 'roles', 3000, 'fillbots');
  ok(h.S.players.length === 4 && h.S.players.filter(p => p.bot).length === 2, 'fillbots remplit exactement les places libres (4/4, 2 robots)');
  const names = h.S.players.map(p => p.name.toLowerCase()); ok(new Set(names).size === names.length, 'tous les noms sont uniques');
  h.tx({ t: 'addbot' }); await sleep(200); ok(h.S.players.length === 4, 'impossible de dépasser la taille de la salle');
  const code = h.code; h.tx({ t: 'leave' }); j.tx({ t: 'leave' }); await sleep(400);
  const z = await human('Zed'); z.tx({ t: 'join', name: 'Zed', code }); await sleep(400);
  ok(z.errs.some(e => /introuvable/i.test(e)), 'quand le dernier humain part, la salle (et ses robots) est supprimée');
  [h, j, z].forEach(x => x.ws.close());
}

/* ---------------------------------------------------------------- 3. PARTIES COMPLÈTES */
const SIZES = [4, 5, 6, 8, 10, 12, 15, 18, 7, 9, 11, 13, 14, 16, 17];
function compose(n, focus) {
  const R = E.ROLES, roles = {}, def = id => R.find(r => r.id === id), max = id => def(id).max || 99;
  const add = (id, k = 1) => { roles[id] = Math.min(max(id), (roles[id] || 0) + k); };
  const total = () => Object.values(roles).reduce((a, b) => a + b, 0);
  const wolfIds = ['loup-noir', 'loup-ancien', 'infect', 'loup-blanc'];
  let need = n + (focus === 'voleur' ? 2 : 0);
  if (focus) add(focus, focus === 'soeur' && n >= 6 ? 2 : focus === 'frere' && n >= 8 ? 3 : 1);
  const wolves = () => Object.keys(roles).filter(r => E.WOLFR.has(r)).reduce((a, r) => a + roles[r], 0);
  const wantW = Math.max(1, Math.round(n / 4));
  for (const w of wolfIds) if (wolves() < wantW && total() < need && !roles[w] && Math.random() < 0.3) add(w);
  while (wolves() < wantW && total() < need) add('loup');
  const pool = R.filter(r => r.camp !== 'loups' && r.id !== 'villageois' && !roles[r.id] && !['soeur', 'frere'].includes(r.id)).map(r => r.id);
  while (total() < need && pool.length && Math.random() < 0.7) { const i = Math.floor(Math.random() * pool.length); const id = pool.splice(i, 1)[0]; if (id === 'voleur') continue; add(id); }
  while (total() < need) add('villageois');
  // sécurité : retirer l'excédent éventuel
  while (total() > need) { const k = Object.keys(roles).filter(r => r !== focus && roles[r] > 0).pop(); if (!k) break; roles[k]--; if (!roles[k]) delete roles[k]; }
  return { roles, need };
}
const stats = { games: 0, done: 0, winners: {}, rolesSeen: new Set(), probes: 0, replies: 0, chatMsgs: 0, botMsgs: 0, maxMs: 0, botDeaths: 0, humanDied: 0, nights: 0 };

async function game(idx, focus, n) {
  const t0 = Date.now(), tag = `#${idx} n=${n} focus=${focus || '-'}`;
  const h = await human('Aziz'); stats.games++;
  try {
    h.tx({ t: 'create', name: 'Aziz', size: n }); await until(h, s => s.phase === 'lobby', 4000, 'création');
    h.tx({ t: 'fillbots' }); await until(h, s => s.phase === 'roles', 4000, 'remplissage robots');
    const { roles, need } = compose(n, focus);
    for (const [id, k] of Object.entries(roles)) for (let i = 0; i < k; i++) h.tx({ t: 'role', id, d: 1 });
    await until(h, s => Object.values(s.roles).reduce((a, b) => a + b, 0) === need, 4000, 'composition ' + JSON.stringify(roles));
    h.tx({ t: 'lock' }); await until(h, s => s.phase === 'vote', 4000, 'verrouillage ' + (h.errs.slice(-1)[0] || ''));
    const tv = Date.now();                                                      // élection du Chef : l'humain revote à chaque nouveau tour, les robots votent seuls
    while (h.S.phase === 'vote' && Date.now() - tv < 20000) {
      if (!h.S.voted.includes(h.id)) h.tx({ t: 'vote', target: h.S.cands[Math.floor(Math.random() * h.S.cands.length)] });
      await sleep(120);
    }
    await until(h, s => s.phase === 'play', 15000, 'élection du Chef par les robots');
    h.tx({ t: 'start' }); await until(h, s => s.phase === 'game', 4000, 'démarrage');

    // L'humain joue avec la même logique que les robots ; il accuse aussi un robot à chaque jour pour tester les réponses
    const probe = { night: -1, bot: null, i0: 0, t: 0 }, probed = new Set();
    let lastProgress = Date.now(), lastSig = '';
    h.on = () => {
      const S = h.S, P = h.P; if (!S || !S.g) return;
      const sig = [S.g.night, S.g.step, S.g.awake, Object.keys(S.g.alive).filter(k => S.g.alive[k]).length, S.g.dv.length, (S.chat || []).length, S.speaker].join('|');
      if (sig !== lastSig) { lastSig = sig; lastProgress = Date.now(); }
      if (S.g.winner) return;
      const pl = B.plan(S, P, h.id);
      if (pl) {
        const key = pl + '|' + B.actKey(S, P, h.id);
        if (!h.sent.has(key)) {
          h.sent.add(key);
          const delay = pl === 'tovote' ? 1800 : pl === 'act:defense' ? 600 : 30 + Math.random() * 120;
          setTimeout(() => { const S2 = h.S, P2 = h.P; if (!S2 || !S2.g || S2.g.winner) return; if (B.plan(S2, P2, h.id) !== pl) return; const m = B.auto(S2, P2, h.id, h.mem); if (m) h.tx(m); }, delay);
        }
      }
      if (S.g.step === 'talk' && P && P.alive && probe.night !== S.g.night && !probed.has(S.g.night)) {         // l'humain accuse un robot vivant par son prénom
        const bots = S.players.filter(p => p.bot && S.g.alive[p.id]);
        if (bots.length) {
          probed.add(S.g.night); const bt = bots[Math.floor(Math.random() * bots.length)];
          Object.assign(probe, { night: S.g.night, bot: bt.id, i0: (S.chat || []).length ? S.chat[S.chat.length - 1].i : 0, t: Date.now(), name: bt.name, got: null });
          setTimeout(() => h.tx({ t: 'say', text: `${bt.name}, tu es très louche, je pense que tu es un loup !` }), 120);
          stats.probes++;
          probe.watch = setTimeout(() => { if (!probe.got) probe.missed = true; }, 6000);
        }
      }
      if (probe.bot && !probe.got) {
        const rep = (S.chat || []).find(m => m.id === probe.bot && m.i > probe.i0 && m.text.includes('Aziz'));
        if (rep) { probe.got = true; stats.replies++; }
      }
    };
    h.on();
    // attend la fin de partie, détecte tout blocage (aucun progrès pendant 25 s réelles)
    const stuck = setInterval(() => {}, 1000);
    await new Promise((resolve, reject) => {
      const iv = setInterval(() => {
        if (h.S && h.S.g && h.S.g.winner) { clearInterval(iv); resolve(); }
        else if (Date.now() - lastProgress > 25000) {
          clearInterval(iv);
          const g = h.S.g; reject(new Error('BLOCAGE ' + JSON.stringify({ phase: h.S.phase, step: g.step, night: g.night, awake: g.awake, alive: Object.keys(g.alive).filter(k => g.alive[k]).map(k => h.S.players.find(p => p.id === k).name + (h.S.players.find(p => p.id === k).bot ? '🤖' : '')), log: g.log.slice(-3), roles: roles })));
        } else if (Date.now() - t0 > 120000) { clearInterval(iv); reject(new Error('partie trop longue (>120 s)')); }
      }, 100);
    }).finally(() => clearInterval(stuck));
    const g = h.S.g;
    stats.done++; stats.winners[g.winner] = (stats.winners[g.winner] || 0) + 1; stats.nights += g.night;
    Object.values(g.rev).forEach(r => stats.rolesSeen.add(r));
    stats.chatMsgs += (h.S.chat || []).length; stats.botMsgs += (h.S.chat || []).filter(m => m.bot).length;
    if (!h.P.alive) stats.humanDied++;
    stats.maxMs = Math.max(stats.maxMs, Date.now() - t0);
    const bad = h.errs.filter(e => !/rôles ne correspondent/.test(e));
    ok(bad.length === 0, `${tag} : aucune erreur serveur reçue ${bad.length ? JSON.stringify(bad) : ''}`);
    ok(['village', 'loups', 'amoureux', 'flutiste', 'loup-blanc', 'ange', 'nul'].includes(g.winner), `${tag} : vainqueur valide (${g.winner})`);
    process.stdout.write(`   ✓ ${tag} → ${g.winner} en ${g.night} nuit(s), ${((Date.now() - t0) / 1000).toFixed(1)}s, ${(h.S.chat || []).filter(m => m.bot).length} msgs robots\n`);
  } catch (e) {
    fail++; fails.push(`${tag} : ${e.message}`); console.log(`   ✗ ${tag} : ${e.message}`);
  } finally { try { h.ws.close(); } catch (e) {} }
}

(async () => {
  await new Promise(r => { server.listen(0, () => { PORT = server.address().port; r(); }); });
  console.log('=== TEST DES ROBOTS · serveur local port ' + PORT + ' · BOT_SPEED=' + process.env.BOT_SPEED + ' ===');
  unit();
  await lobby();

  const N = +process.env.GAMES || 60, PAR = +process.env.PAR || 6;
  console.log(`\n▶ 3. ${N} parties complètes (1 humain automatique + robots), ${PAR} en parallèle, les 28 rôles couverts`);
  const roleIds = E.ROLES.map(r => r.id); const jobs = [];
  for (let i = 0; i < N; i++) {
    const focus = i < roleIds.length ? roleIds[i] : (Math.random() < 0.5 ? roleIds[Math.floor(Math.random() * roleIds.length)] : null);
    let n = SIZES[i % SIZES.length]; if (focus === 'voleur' && n < 5) n = 5; if (['soeur', 'frere', 'fratrie'].includes(focus) && n < 8) n = 8;
    jobs.push([i + 1, focus, i === 0 ? 18 : n]);
  }
  let next = 0;
  await Promise.all(Array.from({ length: PAR }, async () => { while (next < jobs.length) { const j = jobs[next++]; await game(...j); } }));

  console.log('\n=== BILAN ===');
  console.log(`parties terminées : ${stats.done}/${stats.games} · plus longue : ${(stats.maxMs / 1000).toFixed(1)}s · nuits jouées : ${stats.nights}`);
  console.log('vainqueurs :', JSON.stringify(stats.winners));
  console.log(`rôles vus en fin de partie : ${stats.rolesSeen.size}/28 → manquants : ${roleIds.filter(r => !stats.rolesSeen.has(r)).join(', ') || 'aucun'}`);
  console.log(`débat : ${stats.botMsgs} messages de robots (${stats.chatMsgs} au total) · accusations de l'humain : ${stats.probes} → réponses du robot accusé : ${stats.replies} (${stats.probes ? Math.round(100 * stats.replies / stats.probes) : 0}%)`);
  ok(stats.done === stats.games, `toutes les parties vont jusqu'au bout (${stats.done}/${stats.games})`);
  ok(stats.probes === 0 || stats.replies / stats.probes >= 0.8, `un robot accusé répond dans ≥ 80% des cas (${stats.replies}/${stats.probes})`);
  ok(stats.botMsgs > 0, 'les robots débattent (messages envoyés)');
  console.log(`\n=== RÉSULTAT : ${pass} vérifications OK · ${fail} ÉCHEC(S) ===`);
  if (fail) { console.log('Échecs :'); fails.slice(0, 25).forEach(f => console.log(' - ' + f)); }
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERREUR FATALE', e); process.exit(2); });
