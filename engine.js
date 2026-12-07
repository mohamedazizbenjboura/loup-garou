'use strict';
/* =====================================================================
   MOTEUR DE JEU — Les Loups-Garous de Thiercelieux (règles complètes)
   Pur (sans réseau) pour pouvoir être testé de façon déterministe.
   ===================================================================== */
const ROLES = require('./public/roles.json');
const RN = Object.fromEntries(ROLES.map(r => [r.id, r.name]));
const CAMP = Object.fromEntries(ROLES.map(r => [r.id, r.camp]));
const WOLFR = new Set(['loup', 'loup-noir', 'loup-ancien', 'infect', 'loup-blanc']);
const NOPOW = new Set(['villageois', 'soeur', 'frere', 'ancien']);
const NIGHT = ['voleur', 'cupidon', 'fratrie', 'enfant', 'comedien', 'salvateur', 'voyante', 'loups', 'convert', 'mute', 'loupblanc', 'sorciere', 'corbeau', 'renard', 'flute'];
const COM_POOL = ['voyante', 'salvateur', 'corbeau', 'renard', 'petite-fille'];
const PENDING = ['hunter', 'succ', 'bouc', 'servante', 'tiebreak'];
// Rôle « réveillé » exposé publiquement au Narrateur : les pouvoirs spéciaux des loups restent sous l'étape « loups » (aucune fuite)
const AWAKE_FOLD = { convert: 'loups', mute: 'loups', loupblanc: 'loups' };

const rnd = r => (r.rig && r.rig.rand) || Math.random;
const shuffle = (a, rf = Math.random) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rf() * (i + 1));[a[i], a[j]] = [a[j], a[i]]; } return a; };
const pickOne = (r, a) => a[Math.min(a.length - 1, Math.floor(rnd(r)() * a.length))];
const nm = (r, id) => (r.players.get(id) || {}).name || '?';
const order = r => [...r.players.keys()];
const alive = r => order(r).filter(i => r.g.alive[i]);
const isWolf = (r, id) => !!r.g.infected[id] || WOLFR.has(r.g.roles[id]);
const powerOn = (r, id) => { const g = r.g, ro = g.roles[id]; return !(g.powersLost && CAMP[ro] === 'village' && !NOPOW.has(ro) && !g.infected[id]); };
const rl = (r, role) => alive(r).filter(i => r.g.roles[i] === role && powerOn(r, i));
const total = r => Object.values(r.roles).reduce((a, b) => a + b, 0);
const need = r => r.size + (r.roles.voleur ? 2 : 0);
const note = (r, id, k, t) => { (r.g.notes[id] = r.g.notes[id] || {})[k] = t; };
const neighbors = (r, id) => { const L = alive(r), i = L.indexOf(id), n = L.length; if (i < 0 || n < 2) return []; return [...new Set([L[(i - 1 + n) % n], L[(i + 1) % n]])].filter(x => x !== id); };
const victimShown = r => (r.g.target && !r.g.conv && !r.g.healed) ? r.g.target : null;
const voters = r => alive(r).filter(i => !r.g.noVote[i] && (!r.g.allowed || r.g.allowed.includes(i)));
const isSpy = (r, id) => r.g.alive[id] && ((r.g.roles[id] === 'petite-fille' && powerOn(r, id)) || (r.g.comUse === 'petite-fille' && rl(r, 'comedien')[0] === id));

function validateLock(r) {
  if (total(r) !== need(r)) return `Il faut exactement ${need(r)} rôles.`;
  const roles = Object.keys(r.roles);
  if (!roles.some(x => WOLFR.has(x))) return 'Il faut au moins un loup.';
  if (!roles.some(x => !WOLFR.has(x))) return 'Il faut au moins un rôle qui n\'est pas un loup.';
  return null;
}

/* ---------------- Mise en place ---------------- */
function startGame(r) {
  const rf = rnd(r); let list;
  if (r.rig && r.rig.assign) list = [...r.rig.assign, ...(r.rig.stolen || [])];
  else {
    list = []; for (const [id, n] of Object.entries(r.roles)) for (let i = 0; i < n; i++) list.push(id); shuffle(list, rf);
    // Le Voleur doit être un vrai joueur : jamais dans les 2 cartes face cachée
    if (list.includes('voleur')) {
      const n = list.length - 2;
      for (let i = n; i < list.length; i++) if (list[i] === 'voleur') { const j = list.findIndex((x, k) => k < n && x !== 'voleur'); [list[i], list[j]] = [list[j], list[i]]; }
    }
  }
  const ids = order(r), roles = {}, al = Object.create(null);   // sans prototype : '__proto__', 'constructor'... ne sont jamais des joueurs vivants
  ids.forEach((id, i) => { roles[id] = list[i]; al[id] = true; });
  const com = list.includes('comedien') ? ((r.rig && r.rig.com) ? [...r.rig.com] : shuffle([...COM_POOL], rf).slice(0, 3)) : [];
  r.g = {
    roles, alive: al, stolen: list.slice(ids.length), comCards: com, comUse: null, lovers: null, night: 0, idx: -1, sub: null, step: 'night', acted: {},
    wv: {}, vv: {}, noVote: {}, notes: {}, rev: {}, log: [], hunters: [], succ: [], boucq: [], actor: null, cont: null, tied: [], victim: null,
    protect: null, protectedLast: null, target: null, conv: null, convUsed: {}, infected: {}, ancienUsed: false, lAncienUsed: false, muteUsed: false, muted: null, vround: 0, defended: {}, rv: null, def: null,
    healed: false, poisoned: null, witch: { heal: true, poison: true }, idiot: {}, model: null, mark: null, renardLost: false, spy: {}, caught: null,
    ench: {}, rusty: null, lbTarget: null, allowed: null, jugeReq: false, jugeUsed: false, second: false, powersLost: false, seen: {}, fox: {},
    angeWin: false, winner: null, spoke: {}
  };
  r.phase = 'game'; r.speaker = null;
  startNight(r);
}
function startNight(r) {
  const g = r.g; g.night++; g.idx = -1; g.sub = null; g.step = 'night'; g.acted = {}; g.dawnWait = false;
  Object.assign(g, { rv: null, vround: 0, defended: {}, muted: null, def: null, wv: {}, vv: {}, protect: null, target: null, conv: null, healed: false, poisoned: null, lbTarget: null, mark: null, spy: {}, caught: null, comUse: null, second: false });
  for (const id in g.notes) delete g.notes[id].caught;
  g.log = [...g.log.slice(-8), `🌙 Nuit ${g.night} : le village s'endort…`]; r.speaker = null;
  advance(r);
}
function advance(r) {
  const g = r.g; g.acted = {};
  while (++g.idx < NIGHT.length) { const s = NIGHT[g.idx]; if (actors(r, s).length) { g.sub = s; return; } }
  g.sub = null;
  if (r.pace) { g.dawnWait = true; return; }   // mode "rythmé" (serveur) : le dernier rôle s'est rendormi, le serveur laisse le Narrateur finir PUIS appelle dawn() -> pause visible avant le lever du soleil
  resolveNight(r);
}
/* Lever du jour demandé par le serveur une fois la narration terminée (mode rythmé). */
function dawn(r) {
  const g = r.g; if (!g || !g.dawnWait || g.winner) return false;
  g.dawnWait = false; resolveNight(r); return true;
}

function actors(r, s) {
  const g = r.g, N = g.night, uniq = a => [...new Set(a)], com = () => g.comUse === s ? rl(r, 'comedien').slice(0, 1) : [];
  switch (s) {
    case 'voleur': return N === 1 ? rl(r, 'voleur') : [];
    case 'cupidon': return N === 1 ? rl(r, 'cupidon') : [];
    case 'fratrie': { if (N !== 1) return []; const out = []; ['soeur', 'frere'].forEach(ro => { const a = alive(r).filter(i => g.roles[i] === ro && powerOn(r, i)); if (a.length >= 2) out.push(...a); }); return out; }
    case 'enfant': return N === 1 && !g.model ? rl(r, 'enfant') : [];
    case 'comedien': return g.comCards.length ? rl(r, 'comedien') : [];
    case 'salvateur': case 'voyante': case 'corbeau': return uniq([...rl(r, s), ...com()]);
    case 'renard': return uniq([...(g.renardLost ? [] : rl(r, 'renard')), ...com()]);
    case 'loups': return alive(r).some(i => !isWolf(r, i)) ? alive(r).filter(i => isWolf(r, i)) : [];
    case 'convert': return g.target ? alive(r).filter(i => g.roles[i] === 'infect' && !g.convUsed.infect) : [];
    case 'mute': return (!g.muteUsed && alive(r).length > 2) ? alive(r).filter(i => g.roles[i] === 'loup-noir') : [];
    case 'loupblanc': return (N % 2 === 0 && alive(r).filter(i => isWolf(r, i)).length > 1) ? rl(r, 'loup-blanc') : [];
    case 'sorciere': return (g.witch.heal || g.witch.poison) ? rl(r, 'sorciere') : [];
    case 'flute': return rl(r, 'flutiste').filter(f => alive(r).some(i => i !== f && !g.ench[i]));
  }
  return [];
}

function decideWolves(r) {
  const g = r.g, cnt = {};
  actors(r, 'loups').forEach(i => { const t = g.wv[i]; if (t) cnt[t] = (cnt[t] || 0) + 1; });
  const vals = Object.values(cnt);
  if (!vals.length) { g.target = null; return advance(r); }
  const max = Math.max(...vals), top = Object.keys(cnt).filter(k => cnt[k] === max);
  const t = pickOne(r, top); g.target = t === 'none' ? null : t; advance(r);
}

/* ---------------- Morts ---------------- */
function die(r, ids, cause, kind) {
  const g = r.g, q = [...ids];
  while (q.length) {
    const i = q.shift(); if (!g.alive[i]) continue;
    const role = g.roles[i], had = powerOn(r, i);
    g.alive[i] = false; g.rev[i] = role;
    g.log.push(`☠️ ${nm(r, i)} est mort (${cause}) — ${RN[role] || role}`);
    if (role === 'ange' && g.night === 1 && (kind === 'loups' || kind === 'vote')) g.angeWin = true;
    if (role === 'chasseur' && had) g.hunters.push(i);
    if (role === 'chevalier' && had && kind === 'loups' && !g.rusty) {
      const ids2 = order(r), s = ids2.indexOf(i);
      for (let k = 1; k < ids2.length; k++) { const w = ids2[(s + k) % ids2.length]; if (g.alive[w] && isWolf(r, w)) { g.rusty = { wolf: w, night: g.night }; break; } }
    }
    if (g.lovers && g.lovers.includes(i)) { const o = g.lovers.find(x => x !== i); if (g.alive[o]) { g.log.push(`💔 ${nm(r, o)} meurt de chagrin`); q.push(o); } }
    if (g.model === i) {
      const c = alive(r).find(x => g.roles[x] === 'enfant');
      if (c) { g.roles[c] = 'loup'; g.model = null; note(r, c, 'model', '🐺 Ton modèle est mort : tu deviens un Loup-Garou !'); }
    }
    if (r.chief === i && !g.succ.includes(i)) g.succ.push(i);
  }
}
function winner(r) {
  const g = r.g, al = alive(r);
  if (!al.length) return 'nul';
  const fl = al.filter(i => g.roles[i] === 'flutiste');
  if (fl.length && al.every(i => i === fl[0] || g.ench[i])) return 'flutiste';
  if (g.lovers && al.length === 2 && g.lovers.every(x => g.alive[x]) && isWolf(r, g.lovers[0]) !== isWolf(r, g.lovers[1])) return 'amoureux';
  const wt = al.filter(i => isWolf(r, i)), lb = al.filter(i => g.roles[i] === 'loup-blanc');
  if (al.length === 1 && lb.length) return 'loup-blanc';
  if (!wt.length) return fl.length ? null : 'village';
  if (wt.length === al.length) return lb.length ? null : 'loups';
  if (!lb.length && wt.length >= al.length - wt.length) return 'loups';   // parité : il reste autant de loups que de non-loups. 1 loup + 1 survivant, QUEL QUE SOIT SON RÔLE (villageois, Ancien, Chasseur, Chef…) -> les loups gagnent
  return null;
}
function endGame(r, w) { const g = r.g; g.winner = w; g.step = 'end'; g.sub = null; g.dawnWait = false; g.rev = { ...g.roles }; r.speaker = null; }

// Après des morts : tirs du chasseur, victoire, successeur du chef, Bouc… puis la suite
function settle(r, cont) {
  const g = r.g;
  for (;;) {
    if (g.hunters.length) {
      const h = g.hunters.shift();
      if (!(r.players.get(h) || {}).left && alive(r).length) { g.step = 'hunter'; g.actor = h; g.cont = cont; return; }
      continue;
    }
    if (g.angeWin) return endGame(r, 'ange');
    const w = winner(r); if (w) return endGame(r, w);
    if (g.succ.length) {
      const c = g.succ.shift();
      if (!(r.players.get(c) || {}).left) { g.step = 'succ'; g.actor = c; g.cont = cont; return; }
      r.chief = alive(r)[0]; continue;
    }
    if (g.boucq.length) {
      const b = g.boucq.shift();
      if (!(r.players.get(b) || {}).left) { g.step = 'bouc'; g.actor = b; g.cont = cont; return; }
      continue;
    }
    break;
  }
  g.actor = null; proceed(r, cont);
}
function proceed(r, cont) {
  const g = r.g;
  if (cont === 'day') startDay(r);
  else if (cont === 'vote2') { g.jugeUsed = true; g.jugeReq = false; g.second = true; g.step = 'dayvote'; g.vv = {}; g.rv = null; g.vround = 0; g.defended = {}; g.log.push('⚖️ Second vote exigé par le Juge Bègue !'); check(r); }
  else startNight(r);
}
// Le Chef lance le vote du village (appelé par le serveur)
function toVote(r) {
  const g = r.g; if (!g || r.phase !== 'game' || g.step !== 'talk') return false;
  g.step = 'dayvote'; g.vv = {}; g.rv = null; g.vround = 0; g.defended = {}; g.def = null; g.log = ['🗳️ Le vote du village commence.']; r.speaker = null;
  check(r); return true;
}
/* ---------------- Débat tour à tour ----------------
   Le Chef donne la parole à un joueur ; il parle SEUL, puis dit « passe ». Le Chef choisit alors le suivant (parmi ceux qui
   n'ont pas encore parlé aujourd'hui), et ainsi de suite, puis il lance le vote. Le chat écrit, lui, est ouvert à tout moment. */
const canSpeak = (r, i) => !!r.g.alive[i] && r.g.muted !== i && !(r.players.get(i) || {}).left;
const waiting = r => alive(r).filter(i => canSpeak(r, i) && !(r.g.spoke || {})[i]);
function giveFloor(r, by, who) {
  const g = r.g;
  if (!g || r.phase !== 'game' || g.step !== 'talk' || g.winner) return false;
  if (by !== r.chief || !g.alive[by]) return false;                        // seul le Chef donne la parole
  if (typeof who !== 'string' || who === r.speaker || !canSpeak(r, who) || (g.spoke || {})[who]) return false;
  if (r.speaker) return false;                                             // un seul parle à la fois : le Chef doit d'abord cliquer « Passe » (ou le parleur passe lui-même), PUIS choisir le suivant
  r.speaker = who; return true;
}
function passFloor(r, by) {
  const g = r.g;
  if (!g || r.phase !== 'game' || g.step !== 'talk' || g.winner || !r.speaker) return false;
  if (by !== r.speaker && !(by === r.chief && g.alive[by])) return false;   // le parleur « passe » ; le Chef peut aussi couper la parole
  (g.spoke = g.spoke || {})[r.speaker] = true; r.speaker = null;
  if (CFG.firstDayTurns > 0 && g.night === 1 && Object.keys(g.spoke).length >= CFG.firstDayTurns) toVote(r);   // 1er jour : 2 tours de parole seulement, puis le vote démarre tout seul
  return true;
}
function startDay(r) {
  const g = r.g; g.step = 'talk'; g.vv = {}; g.spoke = {}; r.speaker = null;
  const mo = rl(r, 'montreur')[0];
  if (mo && neighbors(r, mo).some(i => isWolf(r, i))) g.log.push('🐻 L\'ours grogne : un loup est voisin du Montreur d\'Ours !');
}

/* ---------------- Nuit -> jour ---------------- */
function resolveNight(r) {
  const g = r.g; g.log = [`🌅 Le jour se lève (nuit ${g.night})`];
  const dead = [], t = g.target;
  if (g.rusty && g.rusty.night < g.night) { if (g.alive[g.rusty.wolf]) dead.push([g.rusty.wolf, 'épée rouillée', 'rusty']); g.rusty = null; }
  if (t) {
    if (g.conv && g.conv.id === t) {
      if (g.protect !== t) {
        if (g.conv.kind === 'infect') { g.infected[t] = true; note(r, t, 'inf', '🧟 Tu as été infecté : tu rejoins les loups (tu gardes ton pouvoir) !'); }
        else { g.roles[t] = 'loup'; note(r, t, 'inf', '🌑 Tu as été transformé en Loup-Garou !'); }
      }
    } else if (!g.healed && g.protect !== t) {
      if (g.roles[t] === 'ancien' && powerOn(r, t) && !g.ancienUsed) g.ancienUsed = true;
      else dead.push([t, 'dévoré par les loups', 'loups']);
    }
  }
  if (g.lbTarget && g.alive[g.lbTarget]) dead.push([g.lbTarget, 'Loup Blanc', 'lb']);
  if (g.poisoned && g.alive[g.poisoned]) dead.push([g.poisoned, 'empoisonné', 'poison']);
  if (g.mark && g.alive[g.mark]) g.log.push(`🐦‍⬛ Le Corbeau a désigné ${nm(r, g.mark)} : 2 voix contre lui aujourd'hui.`);
  const seen = new Set();
  for (const [i, c, k] of dead) { if (seen.has(i)) continue; seen.add(i); die(r, [i], c, k); }
  if (!dead.length) g.log.push('✨ Personne n\'est mort cette nuit.');
  if (g.muted && g.alive[g.muted]) g.log.push(`🤐 ${nm(r, g.muted)} a été réduit au silence : il ne pourra ni parler ni se défendre, et s'il est le plus voté il sera éliminé directement.`);
  settle(r, 'day');
}

/* ---------------- Vote du village ----------------
   Règles de défense / revote (une seule défense par joueur et par jour) :
   - Un seul joueur a le plus de voix  -> il se défend, puis REVOTE : tout joueur vivant peut être voté.
   - Deux joueurs ou plus à égalité    -> ceux qui ne se sont pas encore défendus se défendent, puis REVOTE
                                          (ouvert à tous ; CFG.lockVote = true => limité aux ex-æquo).
   - Un joueur qui s'est DÉJÀ défendu et qui est de nouveau le plus voté ne se défend plus :
       * seul en tête            -> éliminé directement, sans défense
       * à égalité avec des nouveaux -> seuls les nouveaux se défendent, lui reste en lice sans défense
       * tous les ex-æquo se sont déjà défendus -> départage : Bouc Émissaire, puis Chef, sinon personne
   - Réduit au silence par le Loup Noir : ne peut ni parler ni se défendre ; s'il est parmi les plus votés,
     il est éliminé directement (ni défense, ni revote).                                                   */
const CFG = { lockVote: false, chiefVote: 1, ancienVote: 1, firstDayTurns: 2 };   // poids d'une voix au vote du village : le Chef compte 1, l'Ancien compte 1 (mettre 2 pour doubler l'une ou l'autre) ; firstDayTurns : le 1er jour, seulement 2 tours de parole puis le vote (0 = illimité)
function endVote(g) { g.allowed = null; g.rv = null; g.vround = 0; g.defended = {}; g.tied = []; g.def = null; }
function resolveVote(r) {
  const g = r.g, cnt = {};
  Object.entries(g.vv).forEach(([v, t]) => { if (g.alive[t]) cnt[t] = (cnt[t] || 0) + (v === r.chief ? CFG.chiefVote : (g.roles[v] === 'ancien' && powerOn(r, v) ? CFG.ancienVote : 1)); });   // le Chef compte 1 voix, l'Ancien compte 1 voix (réglable dans CFG)
  const first = !g.vround;
  if (first && g.mark && g.alive[g.mark]) cnt[g.mark] = (cnt[g.mark] || 0) + 2;
  g.mark = null; g.vround = (g.vround || 0) + 1;
  const cont = (g.jugeReq && !g.jugeUsed) ? 'vote2' : 'night';
  g.log = ['⚖️ Le village a voté.'];
  const vals = Object.values(cnt);
  if (!vals.length) { endVote(g); g.log.push('Personne n\'est désigné : personne ne meurt.'); return settle(r, cont); }
  const max = Math.max(...vals), top = Object.keys(cnt).filter(k => cnt[k] === max);
  if (g.muted && g.alive[g.muted] && top.includes(g.muted)) {
    const v = g.muted; endVote(g);
    g.log.push(`🤐 ${nm(r, v)} était réduit au silence par le Loup Noir : éliminé directement, sans défense ni revote.`);
    return eliminate(r, v, cont);
  }
  const fresh = top.filter(i => !g.defended[i]);
  if (fresh.length) return startDefense(r, fresh, top, cont);
  endVote(g);
  if (top.length === 1) { g.log.push(`⚖️ ${nm(r, top[0])} s'est déjà défendu : il est éliminé directement.`); return eliminate(r, top[0], cont); }
  const b = rl(r, 'bouc')[0];
  if (b) { g.log.push('🐐 Égalité persistante : le Bouc Émissaire paie pour tous.'); die(r, [b], 'bouc émissaire', 'vote'); g.boucq.push(b); return settle(r, cont); }
  if (r.chief && g.alive[r.chief]) { g.step = 'tiebreak'; g.tied = top; g.cont = cont; g.log.push('⚖️ Égalité persistante ! Le Chef tranche.'); return; }
  g.log.push('Égalité persistante : personne ne meurt.'); return settle(r, cont);
}
/* ---------------- Défense puis revote ---------------- */
function startDefense(r, fresh, top, cont) {
  const g = r.g, names = fresh.map(i => nm(r, i)).join(', ');
  g.def = { queue: [...fresh], cur: null, cont, tied: [...top], fresh: [...fresh], locked: !!(CFG.lockVote && top.length > 1) };
  g.step = 'defense'; g.vv = {}; g.tied = [...top];
  fresh.forEach(i => { g.defended[i] = true; });
  g.log = [top.length > 1
    ? `⚖️ Égalité parfaite entre ${top.map(i => nm(r, i)).join(', ')} : ${names} ${fresh.length > 1 ? 'se défendent chacun' : 'se défend'}, puis le village revote${g.def.locked ? ' (uniquement entre eux)' : ' (n\'importe qui peut être voté)'}.`
    : `🗣️ ${names} est le plus accusé : il se défend, puis le village revote (n'importe qui peut être voté).`];
  nextDefender(r);
}
function nextDefender(r) {
  const g = r.g, d = g.def; if (!d) return;
  while (d.queue.length && (!g.alive[d.queue[0]] || d.queue[0] === g.muted)) d.queue.shift();
  if (!d.queue.length) return endDefense(r);
  d.cur = d.queue.shift(); r.speaker = d.cur;
}
function endDefense(r) {
  const g = r.g, d = g.def; r.speaker = null; g.def = null;
  const c = d.tied.filter(i => g.alive[i]);
  g.step = 'dayvote'; g.vv = {}; g.rv = (d.locked && c.length > 1) ? c : null; g.tied = g.rv ? c : [];
  g.log = [g.rv ? `🔒 Vote verrouillé : uniquement entre ${c.map(i => nm(r, i)).join(', ')}.` : '🗳️ Revote : tout joueur vivant peut être voté.'];
  check(r);
}
function eliminate(r, v, cont) {
  const g = r.g, role = g.roles[v];
  if (role === 'idiot' && powerOn(r, v) && !g.idiot[v]) { g.idiot[v] = true; g.noVote[v] = true; g.log.push(`🤡 ${nm(r, v)} est l'Idiot du Village : épargné, mais il ne votera plus.`); return settle(r, cont); }
  if (role === 'loup-ancien' && !g.lAncienUsed) { g.lAncienUsed = true; g.log.push(`🐺 ${nm(r, v)} était un Loup Ancien : il survit cette fois !`); return settle(r, cont); }
  const sv = rl(r, 'servante').find(i => i !== v);
  if (sv) { g.step = 'servante'; g.actor = sv; g.victim = v; g.cont = cont; return; }
  finishElim(r, v, false, cont);
}
function finishElim(r, v, take, cont) {
  const g = r.g;
  if (take) {
    const sv = g.actor, vr = g.roles[v];
    g.roles[sv] = vr; g.roles[v] = 'servante';
    if (g.lovers) g.lovers = g.lovers.map(x => x === v ? sv : (x === sv ? v : x));
    [g.infected[sv], g.infected[v]] = [g.infected[v], g.infected[sv]];
    note(r, sv, 'serv', `🧹 Tu as pris le rôle de ${RN[vr]} !`);
  }
  die(r, [v], 'vote du village', 'vote');
  if (g.roles[v] === 'ancien' && !g.powersLost) { g.powersLost = true; g.log.push('👴 L\'Ancien est mort : les villageois perdent leurs pouvoirs !'); }
  g.actor = null; settle(r, cont);
}

/* ---------------- Actions des joueurs ---------------- */
function act(r, id, m) {
  const g = r.g; if (!g || r.phase !== 'game' || g.winner) return false;
  const al = t => typeof t === 'string' && Object.prototype.hasOwnProperty.call(g.alive, t) && !!g.alive[t];
  const step = g.step;
  if (step === 'hunter') { if (id === g.actor && al(m.target)) { g.log = [`🏹 ${nm(r, id)} tire !`]; const c = g.cont; g.actor = null; die(r, [m.target], 'tir du chasseur', 'hunter'); settle(r, c); return true; } return false; }
  if (step === 'succ') { if (id === g.actor && al(m.target) && m.target !== id) { r.chief = m.target; g.log.push(`👑 ${nm(r, m.target)} devient Chef du village`); const c = g.cont; g.actor = null; settle(r, c); return true; } return false; }
  if (step === 'bouc') { if (id === g.actor) { g.allowed = [...new Set((Array.isArray(m.ids) ? m.ids : []).filter(al))]; g.log.push('🐐 Le Bouc a désigné ceux qui pourront voter demain.'); const c = g.cont; g.actor = null; settle(r, c); return true; } return false; }
  if (step === 'defense') { const d = g.def; if (d && m.do === 'enddef' && (id === d.cur || (id === r.chief && g.alive[id]))) { nextDefender(r); return true; } return false; }
  if (step === 'tiebreak') { if (id === r.chief && g.alive[id] && g.tied.includes(m.target)) { eliminate(r, m.target, g.cont); return true; } return false; }
  if (step === 'servante') { if (id === g.actor && (m.do === 'take' || m.do === 'no')) { finishElim(r, g.victim, m.do === 'take', g.cont); return true; } return false; }
  if (!g.alive[id]) return false;

  if (m.do === 'second' && (step === 'talk' || step === 'dayvote') && g.roles[id] === 'juge' && powerOn(r, id) && !g.jugeUsed && !g.jugeReq) { g.jugeReq = true; return true; }
  if (step === 'dayvote') {
    if (!voters(r).includes(id) || !al(m.target) || m.target === id) return false;
    if (g.rv && !g.rv.includes(m.target)) return false;
    g.vv[id] = m.target; if (voters(r).every(i => g.vv[i])) resolveVote(r); return true;
  }
  if (step !== 'night' || !g.sub) return false;
  const s = g.sub;
  if (m.do === 'spy') {
    if (s === 'loups' && isSpy(r, id) && !g.spy[id]) {
      g.spy[id] = true;
      if (rnd(r)() < 0.25) { g.caught = id; alive(r).filter(i => isWolf(r, i)).forEach(w => note(r, w, 'caught', `👧 ${nm(r, id)} vous espionne : c'est la Petite Fille !`)); }
      return true;
    }
    return false;
  }
  if (!actors(r, s).includes(id)) return false;
  const role = g.roles[id];
  switch (s) {
    case 'voleur': {
      const forced = g.stolen.every(x => WOLFR.has(x));
      if (m.do === 'take' && (m.idx === 0 || m.idx === 1)) { const c = g.stolen[m.idx]; g.stolen[m.idx] = g.roles[id]; g.roles[id] = c; note(r, id, 'vol', `🎭 Tu as volé la carte ${RN[c]}`); advance(r); return true; }
      if (m.do === 'keep' && !forced) { advance(r); return true; }
      return false;
    }
    case 'cupidon': if (al(m.a) && al(m.b) && m.a !== m.b) { g.lovers = [m.a, m.b]; advance(r); return true; } return false;
    case 'fratrie': if (m.do === 'ok') { g.acted[id] = true; check(r); return true; } return false;
    case 'enfant': if (al(m.target) && m.target !== id) { g.model = m.target; advance(r); return true; } return false;
    case 'comedien':
      if (m.do === 'pick' && g.comCards.includes(m.card)) { g.comUse = m.card; g.comCards = g.comCards.filter(c => c !== m.card); advance(r); return true; }
      if (m.do === 'pass') { advance(r); return true; } return false;
    case 'salvateur': if (al(m.target) && m.target !== g.protectedLast) { g.protect = m.target; g.protectedLast = m.target; advance(r); return true; } return false;
    case 'voyante': if (al(m.target) && m.target !== id) { g.seen[id] = { id: m.target, role: g.roles[m.target] }; advance(r); return true; } return false;
    case 'corbeau': if (m.target === 'none') { g.mark = null; advance(r); return true; } if (al(m.target) && m.target !== id) { g.mark = m.target; advance(r); return true; } return false;
    case 'renard':
      if (al(m.target) && m.target !== id) {
        const ok = [m.target, ...neighbors(r, m.target)].some(i => isWolf(r, i));
        g.fox[id] = { id: m.target, ok }; if (!ok && role === 'renard') g.renardLost = true; advance(r); return true;
      } return false;
    case 'loups':
      if (m.target === 'none' || (al(m.target) && !isWolf(r, m.target))) { g.wv[id] = m.target; g.acted[id] = true; check(r); return true; } return false;
    case 'convert':
      if (m.do === 'convert') { g.conv = { id: g.target, kind: role }; g.convUsed[role] = true; g.acted[id] = true; check(r); return true; }
      if (m.do === 'pass') { g.acted[id] = true; check(r); return true; } return false;
    case 'mute':
      if (m.do === 'pass') { advance(r); return true; }
      if (al(m.target) && m.target !== id) { g.muted = m.target; g.muteUsed = true; advance(r); return true; } return false;
    case 'loupblanc':
      if (m.do === 'pass') { advance(r); return true; }
      if (al(m.target) && m.target !== id && isWolf(r, m.target)) { g.lbTarget = m.target; advance(r); return true; } return false;
    case 'sorciere':
      if (m.do === 'heal' && g.witch.heal && victimShown(r)) { g.witch.heal = false; g.healed = true; }
      else if (m.do === 'poison' && g.witch.poison && al(m.target) && m.target !== id && !g.poisoned) { g.witch.poison = false; g.poisoned = m.target; }
      else if (m.do !== 'done') return false;
      if (m.do === 'done' || (!g.witch.heal && !g.witch.poison)) advance(r);
      return true;
    case 'flute': {
      const c = alive(r).filter(i => i !== id && !g.ench[i]);
      const pick = [...new Set([m.a, m.b].filter(x => x && c.includes(x)))];
      if (pick.length >= Math.min(2, c.length) && pick.length > 0) { pick.slice(0, 2).forEach(x => g.ench[x] = true); advance(r); return true; }
      return false;
    }
  }
  return false;
}

// Re-vérifie l'étape en cours (après un départ ou une action collective)
function check(r) {
  const g = r.g; if (!g || g.winner) return;
  if (g.step === 'night' && g.sub) {
    const a = actors(r, g.sub);
    if (!a.length) return advance(r);
    if (['loups', 'fratrie', 'convert'].includes(g.sub) && a.every(i => g.acted[i])) return g.sub === 'loups' ? decideWolves(r) : advance(r);
  } else if (g.step === 'dayvote') {
    // Vote verrouillé : si un candidat a fui, le verrou saute (un seul candidat ne pourrait même pas voter)
    if (g.rv) {
      g.rv = g.rv.filter(i => g.alive[i]);
      if (g.rv.length < 2) {
        const cont = (g.jugeReq && !g.jugeUsed) ? 'vote2' : 'night';
        g.rv = null; g.allowed = null; g.tied = [];
        g.log = ['🔓 Un candidat a fui le village : le vote verrouillé est annulé, personne n\'est éliminé.'];
        return settle(r, cont);
      }
    }
    if (voters(r).every(i => g.vv[i])) resolveVote(r);
  }
}
function playerLeft(r, id) {
  const g = r.g, p = r.players.get(id); if (!p || p.left) return;
  p.left = true; p.ws = null; if (g.winner) return;
  if (g.alive[id]) die(r, [id], 'a fui le village', 'left');
  g.hunters = g.hunters.filter(h => h !== id); g.boucq = g.boucq.filter(b => b !== id);
  if (r.chief === id) { g.succ = g.succ.filter(c => c !== id); const a = alive(r); if (a.length) { r.chief = a[0]; g.log.push(`👑 ${nm(r, r.chief)} devient Chef du village`); } }
  if (PENDING.includes(g.step) && (g.actor === id || (g.step === 'tiebreak' && r.chief === id))) {
    const c = g.cont; g.actor = null;
    if (g.step === 'tiebreak') return eliminate(r, pickOne(r, g.tied.filter(x => g.alive[x]).concat(g.tied.length ? [] : [])) || g.tied[0], c);
    if (g.step === 'servante') return finishElim(r, g.victim, false, c);
    if (g.step === 'succ') { const a = alive(r); if (a.length) r.chief = a[0]; }
    return settle(r, c);
  }
  if (g.step === 'defense') { const w = winner(r); if (w) return endGame(r, w); if (g.def && g.def.cur === id) nextDefender(r); return; }
  if (!PENDING.includes(g.step)) { const w = winner(r); if (w) return endGame(r, w); check(r); }
}

/* ---------------- Vues envoyées aux clients ---------------- */
function pub(r) {
  const g = r.g;
  return {
    code: r.code, size: r.size, need: need(r), phase: r.phase, host: r.host, chief: r.chief, speaker: r.speaker, talkLimit: (g && g.night === 1) ? CFG.firstDayTurns : 0, spoke: g ? Object.keys(g.spoke || {}) : [],
    players: [...r.players.values()].map(p => ({ id: p.id, name: p.name, left: !!p.left, bot: !!p.bot, off: !!p.off })),
    chat: (r.chat || []).slice(-40),
    roles: r.roles, voted: Object.keys(r.votes), cands: r.cands, tally: r.tally, round: r.round,
    g: g && { night: g.night, step: g.step, alive: g.alive, rev: g.rev, log: g.log, winner: g.winner, idiot: g.idiot, dv: Object.keys(g.vv), noVote: g.noVote, tied: g.tied, second: g.second, rv: g.rv || null, vround: g.vround || 0, muted: g.muted || null, cue: (g.step === 'night' && g.sub === 'loups') ? 'loups' : null, awake: (g.step === 'night' && g.sub) ? (AWAKE_FOLD[g.sub] || g.sub) : null, dawnWait: !!(g.step === 'night' && g.dawnWait), def: g.def ? { cur: g.def.cur, queue: g.def.queue, tied: g.def.tied, fresh: g.def.fresh, locked: g.def.locked } : null }
  };
}
function priv(r, id) {
  const g = r.g; if (!g) return null;
  const role = g.roles[id], p = { role, alive: !!g.alive[id], notes: Object.values(g.notes[id] || {}), muted: g.muted === id };
  if (isWolf(r, id)) p.wolves = order(r).filter(i => isWolf(r, i));
  if (g.lovers && g.lovers.includes(id)) p.lover = g.lovers.find(x => x !== id);
  if (role === 'soeur' || role === 'frere') p.siblings = order(r).filter(i => g.roles[i] === role && i !== id);
  if (g.seen[id]) p.seen = g.seen[id];
  if (g.fox[id]) p.fox = g.fox[id];
  if (role === 'enfant' && g.model) p.model = g.model;
  if (g.ench[id] || role === 'flutiste') p.ench = Object.keys(g.ench).filter(i => g.ench[i] && g.alive[i] && i !== id);
  if (role === 'comedien') p.cards = g.comCards;
  if (g.spy[id]) p.spying = true;
  if (g.winner) return p;
  const s = g.step;
  if (['hunter', 'succ', 'bouc', 'servante'].includes(s)) { if (g.actor === id) p.act = { kind: s, victim: g.victim }; }
  else if (s === 'tiebreak') { if (id === r.chief && g.alive[id]) p.act = { kind: 'tiebreak', tied: g.tied }; }
  else if (s === 'defense') { if (g.def && (g.def.cur === id || (id === r.chief && g.alive[id]))) p.act = { kind: 'defense', self: g.def.cur === id }; }
  else if (g.alive[id]) {
    if (s === 'night' && g.sub && actors(r, g.sub).includes(id)) {
      const k = g.sub, a = { kind: k, done: !!g.acted[id] }; p.act = a;
      if (k === 'voleur') { a.cards = g.stolen; a.forced = g.stolen.every(x => WOLFR.has(x)); }
      if (k === 'salvateur') a.last = g.protectedLast;
      if (k === 'loups') a.voted = g.wv[id] || null;
      if (k === 'convert') a.victim = g.target;
      if (k === 'sorciere') { a.victim = victimShown(r); a.heal = g.witch.heal; a.poison = g.witch.poison; }
      if (k === 'comedien') a.cards = g.comCards;
      if (k === 'flute') a.cands = alive(r).filter(i => i !== id && !g.ench[i]);
      if (k === 'mute') a.cands = alive(r).filter(i => i !== id);
    } else if (s === 'night' && g.sub === 'loups' && isSpy(r, id) && !g.spy[id]) p.canSpy = true;
    else if (s === 'dayvote' && voters(r).includes(id)) p.act = { kind: 'dayvote', voted: g.vv[id] || null, rv: g.rv || null, round: g.vround || 0 };
    if ((s === 'talk' || s === 'dayvote') && role === 'juge' && powerOn(r, id) && !g.jugeUsed) { p.canSecond = !g.jugeReq; p.jugeReq = g.jugeReq; }
  }
  return p;
}

module.exports = { CFG, ROLES, RN, CAMP, WOLFR, NIGHT, startGame, toVote, giveFloor, passFloor, waiting, act, check, dawn, playerLeft, pub, priv, validateLock, total, need, alive, isWolf, powerOn, actors, winner, voters };
