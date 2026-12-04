'use strict';
/* TEST LOURD DU MOTEUR A 18 JOUEURS
   - compositions fixes couvrant les 28 roles (+ cas limites) puis compositions aleatoires
   - bots aleatoires qui jouent TOUTES les actions possibles, avec actions invalides injectees
   - invariants verifies a chaque pas : pas de blocage, pas de fuite de role, victoire coherente,
     amoureux, chef vivant, etat inchange apres une action refusee, aucune exception
   - departs aleatoires de joueurs (comme une deconnexion reelle)
   - reproductible : chaque partie a une graine ; une erreur affiche la graine pour rejouer
   Usage : node test_engine18.js [parties_par_composition=400] [aleatoires=6000] [graine=1]
           SEED_ONE=123456 node test_engine18.js          (rejoue une seule partie)                     */
const E = require('./engine.js');
const PER = +(process.argv[2] || 400), RANDN = +(process.argv[3] || 6000), SEED0 = +(process.argv[4] || 1);
const WOLFR = new Set(['loup', 'loup-noir', 'loup-ancien', 'infect', 'loup-blanc']);
const ROLE_IDS = E.ROLES.map(r => r.id), MAXR = Object.fromEntries(E.ROLES.map(r => [r.id, r.max || 99]));
const mulberry = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

/* ----- 7 compositions fixes de 18 joueurs (le Voleur ajoute 2 cartes) ----- */
const FIXED = [
  { n: 'F1 tous loups spéciaux + village riche', roles: { 'loup-noir': 1, 'loup-ancien': 1, infect: 1, 'loup-blanc': 1, loup: 1, voyante: 1, sorciere: 1, chasseur: 1, cupidon: 1, salvateur: 1, 'petite-fille': 1, ancien: 1, idiot: 1, bouc: 1, villageois: 4 } },
  { n: 'F2 voleur + infos + fratries (20 cartes)', roles: { loup: 3, voleur: 1, corbeau: 1, renard: 1, montreur: 1, comedien: 1, juge: 1, chevalier: 1, servante: 1, enfant: 1, soeur: 2, frere: 3, villageois: 3 } },
  { n: 'F3 solos : flûtiste + ange + loup blanc', roles: { flutiste: 1, ange: 1, 'loup-blanc': 1, 'loup-noir': 1, infect: 1, cupidon: 1, sorciere: 1, voyante: 1, chasseur: 1, salvateur: 1, loup: 2, villageois: 6 } },
  { n: 'F4 18 rôles uniques sans villageois', roles: { loup: 1, 'loup-noir': 1, infect: 1, 'loup-ancien': 1, voyante: 1, sorciere: 1, chasseur: 1, cupidon: 1, 'petite-fille': 1, idiot: 1, bouc: 1, ancien: 1, renard: 1, corbeau: 1, montreur: 1, juge: 1, chevalier: 1, servante: 1 } },
  { n: 'F5 limite : 1 loup contre 17', roles: { loup: 1, villageois: 17 } },
  { n: 'F6 limite : 9 loups contre 9', roles: { loup: 5, 'loup-noir': 1, 'loup-ancien': 1, infect: 1, 'loup-blanc': 1, villageois: 6, voyante: 1, sorciere: 1, chasseur: 1 } },
  { n: 'F7 enfant sauvage, comédien, ange, frères, sœurs, voleur', roles: { loup: 2, 'loup-noir': 1, voleur: 1, enfant: 1, comedien: 1, ange: 1, soeur: 2, frere: 3, cupidon: 1, chasseur: 1, villageois: 6 } },
  { n: 'F8 flûtiste + 17 : toutes les chances de charme', roles: { flutiste: 1, loup: 2, voyante: 1, sorciere: 1, salvateur: 1, villageois: 12 } },
];
function randomComp(rf, size = 18) {
  for (;;) {
    const roles = {}; let tot = 0; const volr = rf() < .25, need = size + (volr ? 2 : 0);
    const nw = 1 + Math.floor(rf() * 8);
    for (let i = 0; i < nw; i++) { const id = ['loup', 'loup', 'loup', 'loup-noir', 'loup-ancien', 'infect', 'loup-blanc'][Math.floor(rf() * 7)]; if ((roles[id] || 0) < MAXR[id]) { roles[id] = (roles[id] || 0) + 1; tot++; } }
    if (volr) { roles.voleur = 1; tot++; }
    const pool = ROLE_IDS.filter(x => !WOLFR.has(x) && x !== 'voleur' && x !== 'villageois');
    let guard = 0;
    while (tot < need && guard++ < 500) { const id = rf() < .12 ? 'villageois' : pool[Math.floor(rf() * pool.length)]; if ((roles[id] || 0) < MAXR[id]) { roles[id] = (roles[id] || 0) + 1; tot++; } }
    const r = { size, roles }; if (tot === need && !E.validateLock(r)) return roles;
  }
}

/* ----- creation de salle comme server.js ----- */
function mkRoom(size, roles, rf) {
  const r = { code: 'TEST', size, host: 'p0', phase: 'game', players: new Map(), roles, votes: {}, cands: [], chief: null, speaker: null, round: 0, tally: null, g: null, rig: { rand: rf } };
  for (let i = 0; i < size; i++) r.players.set('p' + i, { id: 'p' + i, name: 'J' + i, ws: {} });
  r.chief = 'p' + Math.floor(rf() * size);
  return r;
}

/* ----- bots (memes regles que test_live.js, avec generateur seede) ----- */
function botMove(r, id, rf) {
  const g = r.g, P = E.priv(r, id), a = P && P.act; if (!a) return null;
  const pk = x => x[Math.floor(rf() * x.length)];
  const al = E.alive(r), oth = al.filter(i => i !== id), wolves = P.wolves || [];
  switch (a.kind) {
    case 'voleur': return (a.forced || rf() < .5) ? { do: 'take', idx: rf() < .5 ? 0 : 1 } : { do: 'keep' };
    case 'cupidon': { const x = pk(al); return { a: x, b: pk(al.filter(i => i !== x)) }; }
    case 'fratrie': return a.done ? null : { do: 'ok' };
    case 'enfant': return { target: pk(oth) };
    case 'comedien': return a.cards && a.cards.length && rf() < .7 ? { do: 'pick', card: pk(a.cards) } : { do: 'pass' };
    case 'salvateur': return { target: pk(al.filter(i => i !== a.last)) };
    case 'voyante': case 'renard': return { target: pk(oth) };
    case 'corbeau': return rf() < .3 ? { target: 'none' } : { target: pk(oth) };
    case 'loups': return a.voted ? null : { target: rf() < .05 ? 'none' : pk(al.filter(i => !wolves.includes(i))) };
    case 'convert': return a.done ? null : (rf() < .6 ? { do: 'convert' } : { do: 'pass' });
    case 'loupblanc': { const t = al.filter(i => i !== id && wolves.includes(i)); return rf() < .5 || !t.length ? { do: 'pass' } : { target: pk(t) }; }
    case 'sorciere':
      if (a.heal && a.victim && rf() < .5) return { do: 'heal' };
      if (a.poison && rf() < .3) return { do: 'poison', target: pk(oth) };
      return { do: 'done' };
    case 'flute': { const c = [...a.cands], x = pk(c); return { a: x, b: c.length > 1 ? pk(c.filter(i => i !== x)) : undefined }; }
    case 'hunter': return { target: pk(al) };
    case 'succ': return { target: pk(oth) };
    case 'bouc': return { ids: rf() < .3 ? al.filter(() => rf() < .6) : al };
    case 'servante': return { do: rf() < .5 ? 'take' : 'no' };
    case 'tiebreak': return { target: pk(a.tied) };
    case 'dayvote': return a.voted ? null : { target: pk(a.rv ? oth.filter(i => a.rv.includes(i)) : oth) };
    case 'defense': return a.self || rf() < .1 ? { do: 'enddef' } : null;
    case 'mute': return rf() < .4 ? { do: 'pass' } : { target: pk(a.cands) };
  }
  return null;
}
const GARBAGE = rf => [{}, { do: 'zzz' }, { target: 'nope' }, { target: null }, { target: { x: 1 } }, { target: [1, 2] }, { ids: 'abc' }, { a: 'p0', b: 'p0' }, { do: 'take', idx: 9 }, { do: 'pick', card: 'xx' }, { target: '__proto__' }, { do: 'heal' }, { do: 'poison' }, { do: 'convert' }, { do: 'enddef' }, { do: 'second' }, { do: 'spy' }][Math.floor(rf() * 17)];

const stats = { games: 0, steps: 0, winners: {}, kinds: {}, spec: {}, rolesPresent: {}, rolesAliveFirstNight: {}, maxNight: 0, leaves: 0, garbage: 0, garbageOK: 0, nightsHist: {}, ms: 0 };
const failures = [];
const KIND_OF = { voleur: 'voleur', cupidon: 'cupidon', soeur: 'fratrie', frere: 'fratrie', enfant: 'enfant', comedien: 'comedien', salvateur: 'salvateur', voyante: 'voyante', loup: 'loups', 'loup-noir': 'mute', 'loup-blanc': 'loupblanc', infect: 'convert', sorciere: 'sorciere', corbeau: 'corbeau', renard: 'renard', flutiste: 'flute', chasseur: 'hunter', servante: 'servante', bouc: 'bouc' };
const roleKindDone = {};   // role -> set of kinds effectively played by a player holding that role at the time

function fail(seed, name, msg) { failures.push({ seed, name, msg }); if (failures.length <= 40) console.log(`  ✗ [graine ${seed}] ${name} : ${msg}`); }

function checkInvariants(r, seed, name, prevLog) {
  const g = r.g, n = r.players.size, al = E.alive(r), pb = E.pub(r), s = JSON.stringify(pb);
  // 1. aucun role d'un joueur vivant dans la vue publique tant que la partie n'est pas finie
  if (!g.winner) for (const i of al) if (pb.g.rev[i]) return fail(seed, name, `role de ${i} révélé alors qu'il est vivant`);
  for (const i in g.alive) if (!g.alive[i] && !g.rev[i]) return fail(seed, name, `mort ${i} sans rôle révélé`);
  if (!g.winner && /"roles":\{"p\d+"/.test(s)) return fail(seed, name, 'carte des rôles dans pub');
  // 2. vues privées
  for (const id of r.players.keys()) { const P = E.priv(r, id); if (!P) return fail(seed, name, 'priv nul'); if (P.role !== g.roles[id]) return fail(seed, name, `priv(${id}).role incohérent`);
    // fuite : hors "seen" (ce que la Voyante a le droit de voir), la vue privée ne contient qu'UN seul champ "role" : le sien
    if (!g.winner) { const Q = { ...P }; delete Q.seen; const m = JSON.stringify(Q).match(/"role":"/g) || []; if (m.length !== 1) return fail(seed, name, `fuite : ${m.length} champs role dans la vue privée de ${id}`); } }
  // 3. chef vivant sauf succession en attente / jeu terminé
  if (!g.winner && g.step !== 'succ' && r.chief && !g.alive[r.chief] && !g.succ.includes(r.chief)) return fail(seed, name, `chef ${r.chief} mort sans successeur en attente (étape ${g.step})`);
  if (!g.winner && g.step === 'talk' && !g.alive[r.chief]) return fail(seed, name, 'étape débat sans chef vivant : personne ne peut lancer le vote');
  // 4. amoureux : si l'un est mort l'autre aussi (sauf pendant la résolution d'une file)
  if (g.lovers && g.lovers.some(x => !g.alive[x]) && g.lovers.some(x => g.alive[x])) return fail(seed, name, 'un amoureux est mort, pas l\'autre');
  // 5. décompte
  if (al.length > n) return fail(seed, name, 'plus de vivants que de joueurs');
  // 6. pas de blocage : une étape non finale doit avoir quelqu'un pour la débloquer
  if (!g.winner) {
    const st = g.step; let can = false;
    if (st === 'talk') can = !!g.alive[r.chief];
    else for (const id of r.players.keys()) { const P = E.priv(r, id); if (P && P.act) { can = true; break; } }
    if (!can) return fail(seed, name, `BLOCAGE : étape ${st}/${g.sub} sans acteur (nuit ${g.night}) · chef=${r.chief} vivant=${g.alive[r.chief]} parti=${!!(r.players.get(r.chief) || {}).left} · égalité=${JSON.stringify(g.tied)} · vivants=${E.alive(r).length} · succ=${JSON.stringify(g.succ)}`);
  }
}

function checkWinner(r, seed, name) {
  const g = r.g, w = g.winner, al = E.alive(r), isW = i => g.infected[i] || WOLFR.has(g.roles[i]);
  const bad = m => fail(seed, name, `victoire « ${w} » incohérente : ${m}`);
  if (w === 'village' && al.some(isW)) return bad('un loup est encore vivant');
  if (w === 'village' && al.some(i => g.roles[i] === 'flutiste')) return bad('flûtiste vivant');
  if (w === 'loups' && (al.some(i => !isW(i)) || al.some(i => g.roles[i] === 'loup-blanc'))) return bad('non-loup vivant ou loup blanc vivant');
  if (w === 'loup-blanc' && !(al.length === 1 && g.roles[al[0]] === 'loup-blanc')) return bad('le loup blanc n\'est pas seul');
  if (w === 'flutiste' && !al.every(i => g.roles[i] === 'flutiste' || g.ench[i])) return bad('des vivants ne sont pas enchantés');
  if (w === 'amoureux' && !(al.length === 2 && g.lovers && g.lovers.every(x => g.alive[x]))) return bad('les amoureux ne sont pas les seuls vivants');
  if (w === 'ange' && !g.angeWin) return bad('angeWin faux');
  if (w === 'nul' && al.length) return bad('des joueurs sont vivants');
  if (!['village', 'loups', 'loup-blanc', 'flutiste', 'amoureux', 'ange', 'nul'].includes(w)) return bad('valeur inconnue');
  // la partie doit être figée
  for (const id of r.players.keys()) if (E.act(r, id, { target: 'p0', do: 'take' })) return fail(seed, name, 'une action est acceptée après la fin');
}

function playGame(seed, name, roles, opt = {}) {
  const rf = mulberry(seed), brf = mulberry(seed ^ 0x9e3779b9), size = opt.size || 18, t0 = process.hrtime.bigint();
  const r = mkRoom(size, roles, rf);
  const err = E.validateLock(r); if (err) return fail(seed, name, 'composition invalide : ' + err);
  try { E.startGame(r); } catch (e) { return fail(seed, name, 'startGame a levé : ' + e.stack.split('\n').slice(0, 3).join(' | ')); }
  const g = r.g, cnt = {}; Object.values(g.roles).forEach(x => cnt[x] = (cnt[x] || 0) + 1); g.stolen.forEach(x => cnt[x] = (cnt[x] || 0) + 1);
  for (const [k, v] of Object.entries(roles)) if (cnt[k] !== v) return fail(seed, name, `distribution des rôles fausse pour ${k}: ${cnt[k]} ≠ ${v}`);
  if (roles.voleur && Object.values(g.roles).filter(x => x === 'voleur').length !== 1) return fail(seed, name, 'le Voleur est dans les cartes face cachée');
  for (const k of Object.keys(cnt)) { stats.rolesPresent[k] = (stats.rolesPresent[k] || 0) + 1; }
  const startRoles = { ...g.roles }, leavers = new Set(), leaveAt = opt.leave ? [1 + Math.floor(brf() * 120), 1 + Math.floor(brf() * 240)] : [];
  const pids = [...r.players.keys()]; let steps = 0, lastSig = '', same = 0;
  while (g.step !== 'end') {
    if (++steps > 4000) return fail(seed, name, `partie trop longue (${steps} pas, nuit ${g.night}, étape ${g.step}/${g.sub})`);
    if (g.night > 120) return fail(seed, name, 'plus de 120 nuits : partie infinie');
    // départs
    if (opt.leave && leaveAt.includes(steps)) { const cand = pids.filter(i => !r.players.get(i).left); if (cand.length > 3) { const v = cand[Math.floor(brf() * cand.length)]; try { E.playerLeft(r, v); } catch (e) { return fail(seed, name, 'playerLeft a levé : ' + e.stack.split('\n').slice(0, 3).join(' | ')); } leavers.add(v); stats.leaves++; if (g.step === 'end') break; } }
    // état inchangé après action invalide
    if (brf() < .06) {
      const id = pids[Math.floor(brf() * size)], m = GARBAGE(brf), before = JSON.stringify([r.g, r.chief, r.speaker]);
      stats.garbage++;
      let ok; try { ok = E.act(r, id, m); } catch (e) { return fail(seed, name, `action invalide ${JSON.stringify(m)} a levé : ${e.message}`); }
      if (ok) stats.garbageOK++;
      if (!ok && JSON.stringify([r.g, r.chief, r.speaker]) !== before) return fail(seed, name, `action refusée a modifié l'état : ${JSON.stringify(m)} par ${id} à l'étape ${g.step}/${g.sub}`);
      if (g.step === 'end') break;
    }
    const sig = [g.step, g.sub, g.night, g.idx, JSON.stringify(g.vv), g.def && g.def.cur, g.log.length, g.actor, Object.keys(g.acted).length, Object.keys(g.wv).length].join('|');
    if (g.step === 'talk') {
      if (!g.alive[r.chief]) return fail(seed, name, 'débat sans chef vivant');
      if (!E.act(r, 'p9', { do: 'second' }) && false) { /* sonde */ }
      const jg = pids.find(i => g.alive[i] && g.roles[i] === 'juge' && E.priv(r, i).canSecond);
      if (jg && brf() < .5) { const okS = E.act(r, jg, { do: 'second' }); if (okS) stats.spec.second = (stats.spec.second || 0) + 1; }
      E.toVote(r);
    } else {
      let moved = false; const order = pids.filter(i => !r.players.get(i).left || true).sort(() => brf() - .5);
      for (const id of order) {
        if (r.players.get(id).left) continue;
        const P = E.priv(r, id);
        if (P && P.canSpy && brf() < .3) { if (E.act(r, id, { do: 'spy' })) { stats.spec.spy = (stats.spec.spy || 0) + 1; moved = true; } }
        const mv = botMove(r, id, brf); if (!mv) continue;
        const kind = P.act.kind, roleNow = g.roles[id];
        let ok; try { ok = E.act(r, id, mv); } catch (e) { return fail(seed, name, `act(${kind}) a levé : ${e.stack.split('\n').slice(0, 3).join(' | ')}`); }
        if (ok) { moved = true; stats.kinds[kind] = (stats.kinds[kind] || 0) + 1; (roleKindDone[roleNow] = roleKindDone[roleNow] || new Set()).add(kind + ':' + (mv.do || (mv.target ? 'target' : '?'))); if (kind === 'mute' && mv.target) stats.spec.mute = (stats.spec.mute || 0) + 1; if (kind === 'convert' && mv.do === 'convert') stats.spec.infect = (stats.spec.infect || 0) + 1; }
        else if (!(kind === 'defense' || kind === 'fratrie' || kind === 'convert' || kind === 'loups' || kind === 'dayvote')) { return fail(seed, name, `action légitime refusée : ${kind} ${JSON.stringify(mv)} par ${id} (${roleNow}) nuit ${g.night}`); }
        if (g.step === 'end') break;
        break;   // un seul mouvement par tour : on revalide ensuite
      }
      if (!moved && g.step !== 'end') {
        // personne n'a pu jouer : le moteur doit etre dans un état attendu (ex. défense en cours où seul le chef peut passer)
        if (sig === lastSig) { same++; if (same > 40) return fail(seed, name, `BLOCAGE : aucun progrès à l'étape ${g.step}/${g.sub} nuit ${g.night}`); } else same = 0;
      }
    }
    if (sig === lastSig) { same++; if (same > 200) return fail(seed, name, `BLOCAGE (boucle) à l'étape ${g.step}/${g.sub}`); } else same = 0; lastSig = sig;
    stats.steps++;
    checkInvariants(r, seed, name); if (failures.length && failures[failures.length - 1].seed === seed) return;
  }
  checkWinner(r, seed, name);
  stats.games++; stats.winners[g.winner] = (stats.winners[g.winner] || 0) + 1; stats.maxNight = Math.max(stats.maxNight, g.night); stats.nightsHist[g.night] = (stats.nightsHist[g.night] || 0) + 1;
  stats.ms += Number(process.hrtime.bigint() - t0) / 1e6;
}

(async () => {
  console.log(`\n=== MOTEUR · 18 JOUEURS · ${FIXED.length} compositions fixes × ${PER} + ${RANDN} aléatoires (graine ${SEED0}) ===\n`);
  if (process.env.SEED_ONE) { const s = +process.env.SEED_ONE; const rf = mulberry(s); const roles = process.env.FIXED ? FIXED[+process.env.FIXED].roles : randomComp(rf); console.log(JSON.stringify(roles)); playGame(s, 'rejeu', roles, { leave: !!process.env.LEAVE }); console.log(failures.length ? 'ÉCHEC' : 'OK', stats.winners); return; }
  const t0 = Date.now();
  FIXED.forEach((c, ci) => {
    const before = failures.length; let w0 = JSON.stringify(stats.winners);
    for (let k = 0; k < PER; k++) playGame(SEED0 * 1000003 + ci * 100003 + k, c.n, c.roles, { leave: k % 3 === 2 });
    console.log(`${failures.length === before ? '✓' : '✗'} ${c.n}  (${PER} parties, ${failures.length - before} échec(s))`);
  });
  const rf = mulberry(SEED0 + 77); let rbefore = failures.length;
  for (let k = 0; k < RANDN; k++) { const comp = randomComp(rf); playGame(SEED0 * 7000001 + k, 'aléatoire#' + k + ' ' + JSON.stringify(comp), comp, { leave: k % 4 === 3 }); }
  console.log(`${failures.length === rbefore ? '✓' : '✗'} ${RANDN} compositions aléatoires à 18 joueurs  (${failures.length - rbefore} échec(s))`);

  console.log('\n--- COUVERTURE ---');
  console.log('parties terminées :', stats.games, '· pas de jeu :', stats.steps, '· durée moteur :', Math.round((Date.now() - t0) / 1000) + 's');
  console.log('vainqueurs :', JSON.stringify(stats.winners));
  console.log('nuit max :', stats.maxNight, '· départs simulés :', stats.leaves, '· actions invalides injectées :', stats.garbage, '(acceptées car valides par hasard :', stats.garbageOK + ')');
  const allKinds = ['voleur', 'cupidon', 'fratrie', 'enfant', 'comedien', 'salvateur', 'voyante', 'loups', 'convert', 'mute', 'loupblanc', 'sorciere', 'corbeau', 'renard', 'flute', 'hunter', 'succ', 'bouc', 'servante', 'tiebreak', 'dayvote', 'defense'];
  const missing = allKinds.filter(k => !stats.kinds[k]);
  console.log('actions jouées :', Object.entries(stats.kinds).map(([k, v]) => `${k}=${v}`).join(' '));
  console.log('actions JAMAIS jouées :', missing.length ? missing.join(', ') : 'aucune ✓');
  const absent = ROLE_IDS.filter(x => !stats.rolesPresent[x]);
  console.log('rôles présents dans au moins une partie :', ROLE_IDS.length - absent.length + '/28', absent.length ? '· absents : ' + absent.join(', ') : '✓');
  console.log('pouvoirs spéciaux déclenchés :', JSON.stringify(stats.spec));
  console.log('\nÉCHECS TOTAUX :', failures.length);
  if (failures.length) { const seen = new Set(); failures.forEach(f => { const k = f.msg.replace(/p\d+/g, 'pX').replace(/\d+/g, 'N'); if (seen.has(k)) return; seen.add(k); console.log(` - graine ${f.seed} · ${f.name.slice(0, 60)} : ${f.msg}`); }); }
  process.exit(failures.length ? 1 : 0);
})();
