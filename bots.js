'use strict';
/* =====================================================================
   JOUEURS-ROBOTS — de vrais joueurs de la partie, pas de la décoration
   ---------------------------------------------------------------------
   Un robot est un joueur de la salle (r.players) sans connexion réseau.
   Le serveur appelle kick(r, api) après chaque changement d'état ; chaque
   robot décide alors, avec un délai « humain », comme le ferait un joueur :
     - il ne connaît QUE ce que son siège lui montre (E.pub + E.priv) :
       aucune triche (un robot villageois ignore qui est loup) ;
     - il joue tous les rôles de la nuit (loups, voyante, salvateur, sorcière…) ;
     - il vote pour le Chef, vote au village, se défend, tire (chasseur)…
     - il DÉBAT : il lit le chat (humains + robots), mémorise qui accuse qui,
       qui se défend, qui prétend être quoi, ce que dit une « voyante », puis
       répond quand on le cite, accuse, annonce son vote avec une raison, et
       les loups-robots bluffent.
   Les humains peuvent parler par écrit, ou à la voix si la transcription
   vocale du navigateur est activée : leurs phrases arrivent dans le même chat.
   ===================================================================== */
const E = require('./engine.js');
const WOLFR = E.WOLFR, RN = E.RN;

const SPEED = () => { const v = parseFloat(process.env.BOT_SPEED); return v > 0 ? v : 1; };   // tests : BOT_SPEED=0.02
const rnd = () => Math.random();
const pick = a => (a && a.length) ? a[Math.floor(rnd() * a.length)] : null;
const between = (a, b) => a + rnd() * (b - a);
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u2019']/g, ' ');
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fill = (t, v) => t.replace(/\{(\w+)\}/g, (_, k) => (v[k] != null ? v[k] : ''));
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
const MAXSAY = 3;          // messages spontanés par robot et par jour
const MAXREPLY = 3;        // réponses (quand on le cite) par robot et par jour
const voiceMs = t => 1300 + String(t).length * 62;   // durée estimée de lecture à voix haute d'une phrase (synthèse vocale française ≈ 16 caractères / seconde)

const NAMES = ['Léa', 'Hugo', 'Inès', 'Karim', 'Camille', 'Yanis', 'Sarra', 'Mehdi', 'Lucas', 'Amel', 'Théo', 'Maya', 'Rayan', 'Lina', 'Adam', 'Jade', 'Nael', 'Salma', 'Ilyes', 'Zoé', 'Malek', 'Chloé', 'Walid', 'Nora'];

/* ======================= SALLE D'ATTENTE ======================= */
const humansIn = r => [...r.players.values()].filter(p => !p.bot && !p.left);

function addBot(r) {
  if (!r || r.phase !== 'lobby' || r.players.size >= r.size) return null;
  const used = new Set([...r.players.values()].map(p => norm(p.name).trim()));
  let name = pick(NAMES.filter(n => !used.has(norm(n).trim())));
  if (!name) { let k = 1; while (used.has('robot ' + k)) k++; name = 'Robot ' + k; }
  const id = 'bot' + Math.random().toString(36).slice(2, 8);
  r.players.set(id, { id, name, ws: null, tok: null, bot: true });
  if (r.players.size === r.size) r.phase = 'roles';
  return id;
}
function removeBot(r, id) {
  const p = r && r.players.get(id);
  if (!p || !p.bot || (r.phase !== 'lobby' && r.phase !== 'roles')) return false;
  clearTimeout(p.botTimer); clearTimeout(p.sayTimer);
  r.players.delete(id); delete r.votes[id];
  if (r.phase === 'roles') { r.phase = 'lobby'; r.roles = {}; }
  return true;
}
function closeRoom(r) {
  if (!r) return; r.closed = true;
  clearInterval(r.botTick); r.botTick = null;
  for (const p of r.players.values()) { clearTimeout(p.botTimer); clearTimeout(p.sayTimer); }
}

/* ======================= CERVEAU ======================= */
function brain(mem, id) {
  return mem[id] || (mem[id] = {
    susp: {}, claims: {}, seen: 0, said: new Set(), n: 0, rep: 0, day: -1, reply: [], accCount: {}, seerAcc: {}, msgs: {},
    dead: new Set(), newDead: [], told: {}, seerSeen: {}, claimedSelf: false, witch: {}, floorAt: 0, floorN: 0, accused: 0, opened: -1
  });
}
const ACC = ['suspect', 'louche', 'loup', 'mens', 'menteur', 'mensonge', 'bizarre', 'coupable', 'voter', 'vote ', 'votez', 'eliminer', 'tuer', 'pendre', 'wolf', 'liar', 'dangereux', 'accuse', 'trahi', 'sus ', 'fake'];
const DEF = ['innocent', 'confiance', 'fiable', 'honnete', 'gentil', 'pas un loup', 'pas loup', 'je te crois', 'je le crois', 'je la crois', 'trust', 'believe'];
const NEG = /(n est pas|est pas|pas|aucun|jamais)\s+(un\s+|le\s+|la\s+)?(loup|suspect|louche|coupable|menteur)/;
const CLAIMS = [['voyante', /voyant/], ['sorciere', /sorcier/], ['chasseur', /chasseu/], ['cupidon', /cupidon/], ['salvateur', /salvateur/], ['petite-fille', /petite fille/], ['idiot', /idiot/], ['ancien', /\bancien\b/], ['villageois', /villageois/]];
const claimOf = t => {
  if (/je (ne )?suis pas|je n ai pas/.test(t)) return null;
  if (!/(je suis|moi je suis|moi c est|je joue)/.test(t)) return null;
  for (const [r, re] of CLAIMS) if (re.test(t)) return r;
  return null;
};

const aliveIds = S => S.players.filter(p => S.g.alive[p.id]).map(p => p.id);
const nameOf = (S, id) => (S.players.find(p => p.id === id) || {}).name || '?';
const humansAlive = S => S.players.filter(p => !p.bot && !p.left && (!S.g || S.g.alive[p.id])).length;
// joueurs vivants (et non muets) qui n'ont pas encore parlé aujourd'hui : le Chef leur donne la parole à tour de rôle
const waitingIds = S => S.players.filter(p => !p.left && S.g.alive[p.id] && S.g.muted !== p.id && !(S.spoke || []).includes(p.id)).map(p => p.id);

// Met à jour la mémoire d'un robot : faits publics, savoir privé, et lecture du chat
function learn(b, id, S, P) {
  const g = S.g; if (!g) return;
  if (b.day !== g.night) { b.day = g.night; b.n = 0; b.rep = 0; }
  for (const p of S.players) if (!g.alive[p.id] && g.rev[p.id] && !b.dead.has(p.id)) { b.dead.add(p.id); b.newDead.push({ id: p.id, role: g.rev[p.id] }); b.susp[p.id] = -99; }
  if (P) {
    (P.wolves || []).forEach(w => { if (w !== id) b.susp[w] = -99; });
    if (P.lover) b.susp[P.lover] = -99;
    if (P.seen && !b.seerSeen[P.seen.id]) { b.seerSeen[P.seen.id] = P.seen.role; b.susp[P.seen.id] = WOLFR.has(P.seen.role) ? 25 : -4; }
  }
  const names = S.players.map(p => ({ id: p.id, re: new RegExp('(^|[^a-z0-9])' + esc(norm(p.name).trim()) + '([^a-z0-9]|$)') }));
  for (const m of (S.chat || [])) {
    if (m.i <= b.seen) continue; b.seen = m.i;
    b.msgs[m.id] = (b.msgs[m.id] || 0) + 1;
    if (m.id === id) continue;
    const t = norm(m.text);
    const ment = names.filter(n => n.id !== m.id && n.re.test(t)).map(n => n.id);
    const cl = claimOf(t); if (cl) b.claims[m.id] = cl;
    const w = b.claims[m.id] === 'voyante' ? 2 : 1;
    let pol = 0;
    if (NEG.test(t) || DEF.some(x => t.includes(x))) pol = -1; else if (ACC.some(x => t.includes(x))) pol = 1;
    const seerStmt = /(j ai vu|j ai regarde|ma vision|mon pouvoir|j ai sonde)/.test(t) && b.claims[m.id] === 'voyante';
    for (const n of ment) {
      if (n === id) continue;
      let d = pol * w;
      if (seerStmt) { d = /innocent|villageois|gentil|pas (un )?loup/.test(t) ? -2 * w : (/loup/.test(t) ? 3 * w : d); if (d > 0) b.seerAcc[n] = true; }
      if (d) { b.susp[n] = (b.susp[n] || 0) + d; if (d > 0) b.accCount[n] = (b.accCount[n] || 0) + 1; }
    }
    if (ment.includes(id) && b.reply.length < 3) {
      if (pol > 0 || (seerStmt && /loup/.test(t))) { b.reply.push({ to: m.id, kind: 'accused' }); b.accused++; b.susp[m.id] = (b.susp[m.id] || 0) + 0.6; }
      else if (t.includes('?')) b.reply.push({ to: m.id, kind: 'question' });
    }
  }
}

function scoreOf(b, S, c) {
  const g = S.g; let s = b.susp[c] || 0;
  if (s <= -50) return -1e9;
  if (g.night >= 2 && !b.msgs[c]) s += 0.6;      // silencieux depuis le début
  if (S.chief === c) s -= 0.4;                    // le Chef est un peu protégé
  return s;
}
const rank = (b, S, cands) => cands.map(c => [c, scoreOf(b, S, c) + rnd() * 0.5]).filter(x => x[1] > -1e8).sort((x, y) => y[1] - x[1]).map(x => x[0]);
function reason(b, x) {
  if (b.seerAcc[x]) return 'une voyante a désigné ce joueur';
  if ((b.accCount[x] || 0) >= 2) return 'ce joueur est soupçonné par plusieurs personnes';
  if (!b.msgs[x]) return 'ce joueur a très peu parlé';
  return 'son attitude me paraît étrange';
}

/* ======================= PAROLE ======================= */
const T = {
  open1: ['Salut tout le monde ! On n\'a aucune info pour l\'instant : j\'écoute d\'abord avant d\'accuser quelqu\'un.', 'Bonjour le village. Première journée, on est à l\'aveugle : méfiez-vous de ceux qui accusent sans raison.', 'Rien à se mettre sous la dent… Je propose qu\'on écoute chacun, et qu\'on regarde qui reste trop silencieux.'],
  strong: ['Je suis de plus en plus convaincu que {z} est un loup : {why}.', '{z}, tu ne m\'as pas convaincu. {WHY}. Je voterai contre toi.', 'Pour moi c\'est clair : {z}. {WHY}.'],
  mid: ['Je trouve {z} suspect : {why}.', '{z}, j\'aimerais t\'entendre : {why}.', 'Il y a quelque chose chez {z} qui me dérange : {why}.'],
  neutral: ['Pas d\'élément solide pour l\'instant. {z}, qu\'en penses-tu ?', 'Je préfère écouter avant d\'accuser. {z}, {y}, vous avez un indice ?', 'On avance à l\'aveugle. Dites-nous ce que vous pensez, {z}.'],
  bluff: ['Je suis simple villageois, sans pouvoir, mais je surveille tout le monde.', 'Je n\'ai aucun pouvoir spécial, juste mon flair de villageois.'],
  accTop: ['{a}, tu m\'accuses, mais honnêtement {why} chez toi. Je voterai contre toi si ça continue.'],
  accOther: ['{a}, pourquoi moi ? Tu n\'as aucun argument. {z} me paraît bien plus louche : {why}.', 'Je ne suis pas un loup, {a}. Regarde plutôt {z} : {why}.', '{a}, c\'est exactement ce que dirait un loup pour détourner l\'attention. Je soupçonne plutôt {z}.'],
  accRole: ['Je suis {role}, {a}. Je n\'ai aucun intérêt à mentir : regardez plutôt {z}.'],
  accBluff: ['Je suis simple villageois, {a}, je n\'ai aucun pouvoir. Regarde plutôt {z}.'],
  question: ['Bonne question {a}. Pour moi, {z} reste le plus suspect : {why}.', 'Je n\'ai pas de certitude, {a}, mais {z} m\'intrigue : {why}.'],
  vote: ['Je vote contre {z} : {why}.', 'Mon vote ira à {z} : {why}.'],
  def: ['Je ne suis pas un loup. Regardez plutôt {z} : {why}.', 'On m\'accuse sans preuve. Le vrai suspect, pour moi, c\'est {z} : {why}.'],
  chief: ['Bon, on a assez débattu. Passons au vote !', 'Je pense qu\'on a tout dit. Je lance le vote.']
};

// Renvoie le prochain message du robot (ou null s'il n'a rien à dire)
function speak(b, id, S, P) {
  const g = S.g, al = aliveIds(S), others = al.filter(i => i !== id);
  const wolf = !!(P && P.wolves), role = P && P.role;
  const top = rank(b, S, others), z = top[0] || pick(others), y = top.find(x => x !== z);
  if (!z) return null;
  const V = { z: nameOf(S, z), y: y ? nameOf(S, y) : nameOf(S, z), why: reason(b, z), WHY: cap(reason(b, z)) };
  const once = list => { const f = list.map(t => fill(t, V)).filter(t => !b.said.has(t)); return f.length ? pick(f) : null; };

  const rp = b.reply.shift();
  if (rp && b.rep < MAXREPLY) {
    b.rep++;
    V.a = nameOf(S, rp.to);
    if (rp.kind === 'accused') {
      if (z === rp.to) { V.why = reason(b, rp.to); return once(T.accTop); }
      const special = ['chasseur', 'sorciere', 'salvateur', 'cupidon', 'idiot', 'ancien', 'petite-fille', 'voyante'].includes(role);
      if (!wolf && special && !b.claimedSelf && rnd() < 0.45) { b.claimedSelf = true; V.role = RN[role] || role; return once(T.accRole); }
      if (wolf && !b.claimedSelf && rnd() < 0.4) { b.claimedSelf = true; return once(T.accBluff); }
      return once(T.accOther);
    }
    return once(T.question);
  }
  // la voyante-robot révèle parfois ce qu'elle a vu (risque réel : les loups la ciblent ensuite)
  if (role === 'voyante' && P.seen && g.alive[P.seen.id] && b.told[P.seen.id] == null) {
    const bad = WOLFR.has(P.seen.role); b.told[P.seen.id] = true;
    if (bad || rnd() < 0.55) {
      b.claimedSelf = true;
      const x = nameOf(S, P.seen.id);
      return bad ? `Je suis la voyante : cette nuit j'ai vu que ${x} est un loup ! Votons contre lui.` : `Je suis la voyante, et ${x} est innocent : je l'ai vu cette nuit.`;
    }
  }
  const d = b.newDead.shift();
  if (d) {
    const dn = nameOf(S, d.id), rl = RN[d.role] || d.role;
    const t = WOLFR.has(d.role) ? `${dn} était ${rl} : un loup de moins, bravo au village !` : `${dn} était ${rl}, pas un loup. Réfléchissons à qui avait intérêt à frapper.`;
    if (!b.said.has(t)) return t;
  }
  if (g.night <= 1 && b.opened !== g.night) { b.opened = g.night; const t = once(T.open1); if (t) return t; }
  if (wolf && !b.claimedSelf && rnd() < 0.18) { b.claimedSelf = true; return once(T.bluff); }
  const sc = b.susp[z] || 0;
  return once(sc >= 2 ? T.strong : sc >= 0.7 ? T.mid : T.neutral);
}
function lineFor(kind, b, id, S, P, target) {
  const z = target || rank(b, S, aliveIds(S).filter(i => i !== id))[0];
  if (!z) return null;
  const V = { z: nameOf(S, z), why: reason(b, z) };
  return pick(T[kind].map(t => fill(t, V)).filter(t => !b.said.has(t))) || pick(T[kind].map(t => fill(t, V)));
}

/* ======================= DÉCISIONS DE JEU ======================= */
// Que doit faire ce robot maintenant ? (déterministe : sert aussi de clé anti-doublon)
function plan(S, P, id) {
  if (S.phase === 'vote') return S.voted.includes(id) ? null : 'vote';
  if (S.phase !== 'game' || !S.g || S.g.winner || S.g.step === 'end') return null;
  const g = S.g, a = P && P.act;
  if (g.step === 'talk') {                                                   // débat tour à tour
    if (!g.alive[id]) return null;
    if (S.speaker === id) return 'pass';                                     // à moi : je parle seul, puis je passe
    if (S.chief !== id) return null;
    if (S.speaker) { const sp = S.players.find(x => x.id === S.speaker); return (sp && !sp.bot) ? 'chiefpass' : null; }   // un humain monopolise la parole : le Chef-robot la reprend
    return waitingIds(S).length ? 'floor' : 'tovote';
  }
  if (!a || a.done) return null;
  if (a.kind === 'dayvote' && a.voted) return null;
  if (a.kind === 'defense' && !a.self) { const c = g.def && g.def.cur, p = S.players.find(x => x.id === c); return (p && !p.bot) ? 'chiefskip' : null; }
  return 'act:' + a.kind;
}
const actKey = (S, P, id) => {
  const g = S.g, a = P && P.act;
  return [S.phase, S.round, g && g.night, g && g.step, g && g.awake, g && g.vround, g && g.def && g.def.cur, a && a.kind, a && a.done, a && a.voted, a && a.heal, a && a.poison, a && a.victim, S.voted && S.voted.length, S.speaker, S.spoke && S.spoke.length].join('|');
};
function delayFor(pl, S) {
  const hum = humansAlive(S) > 0; let ms;
  if (pl === 'vote') ms = between(1500, 6000);
  else if (pl === 'tovote') ms = hum ? between(4000, 9000) : between(1500, 3000);      // tout le monde a parlé
  else if (pl === 'floor') ms = hum ? between(2500, 6000) : between(800, 1800);
  else if (pl === 'pass') ms = hum ? between(1200, 2600) : between(1500, 3000);        // le Chef (humain) vient de lui donner la parole : il réagit vite et parle seul
  else if (pl === 'chiefpass') ms = between(60000, 90000);
  else if (pl === 'chiefskip') ms = between(65000, 90000);
  else if (pl === 'act:defense') ms = hum ? between(3000, 6000) : between(1500, 3000);
  else if (pl === 'act:dayvote') ms = hum ? between(4000, 22000) : between(1200, 3000);
  else ms = between(2500, 8000);
  if (!hum && pl.startsWith('act:') && pl !== 'act:dayvote' && pl !== 'act:defense') ms *= 0.4;
  return Math.max(30, Math.round(ms * SPEED()));
}

// Construit le message d'action du robot (peut être null)
function makeAct(b, id, S, P, pl, mem) {
  const g = S.g, a = P && P.act;
  if (pl === 'vote') {
    const c = S.cands.filter(x => x !== id).sort();        // après 2 égalités, les robots se rallient comme de vrais joueurs (sinon un vote à 18 peut s'éterniser)
    return { t: 'vote', target: (S.round >= 2 && c.length) ? c[0] : (pick(c) || S.cands[0]) };
  }
  if (pl === 'tovote') return { t: 'tovote' };
  if (pl === 'floor') { const w = waitingIds(S); return w.length ? { t: 'speak', id: pick(w) } : null; }
  if (pl === 'pass' || pl === 'chiefpass') return { t: 'pass' };
  if (pl === 'chiefskip') return { t: 'act', do: 'enddef' };
  const al = aliveIds(S), others = al.filter(i => i !== id), W = (P && P.wolves) || [];
  const top = cands => (rank(b, S, cands)[0]) || pick(cands);
  const act = o => ({ t: 'act', ...o });
  switch (pl.slice(4)) {
    case 'defense': return act({ do: 'enddef' });
    case 'hunter': { const t = top(others); return t ? act({ target: t }) : null; }
    case 'succ': { const r = rank(b, S, others); const t = r[r.length - 1] || pick(others); return t ? act({ target: t }) : null; }
    case 'bouc': return act({ ids: al });
    case 'servante': return act({ do: rnd() < 0.5 ? 'take' : 'no' });
    case 'tiebreak': return act({ target: top(a.tied) });
    case 'dayvote': {
      let c = (a.rv || al).filter(x => x !== id);
      const t = rank(b, S, c)[0] || pick(c); return t ? act({ target: t }) : null;
    }
    case 'voleur': return a.forced ? act({ do: 'take', idx: rnd() < 0.5 ? 0 : 1 }) : (rnd() < 0.65 ? act({ do: 'keep' }) : act({ do: 'take', idx: rnd() < 0.5 ? 0 : 1 }));
    case 'cupidon': { const x = pick(al), y = pick(al.filter(i => i !== x)); return act({ a: x, b: y }); }
    case 'fratrie': return act({ do: 'ok' });
    case 'enfant': return act({ target: pick(others) });
    case 'comedien': return (a.cards && a.cards.length && rnd() < 0.85) ? act({ do: 'pick', card: pick(a.cards) }) : act({ do: 'pass' });
    case 'salvateur': {
      const c = al.filter(x => x !== a.last), seer = c.find(x => b.claims[x] === 'voyante');
      return act({ target: (seer && rnd() < 0.6) ? seer : pick(c) });
    }
    case 'voyante': { const un = others.filter(x => !b.seerSeen[x]), pool = un.length ? un : others; return act({ target: rnd() < 0.6 ? top(pool) : pick(pool) }); }
    case 'corbeau': return rnd() < 0.35 ? act({ target: 'none' }) : act({ target: top(others) });
    case 'renard': return act({ target: pick(others) });
    case 'loups': {
      const c = al.filter(x => !W.includes(x)); if (!c.length) return act({ target: 'none' });
      const w = mem._wolf || (mem._wolf = {}); let t = w[g.night];
      if (!t || !g.alive[t] || W.includes(t)) { const seer = c.find(x => b.claims[x] === 'voyante'); t = (seer && rnd() < 0.6) ? seer : pick(c); w[g.night] = t; }
      return act({ target: t });
    }
    case 'convert': return act({ do: rnd() < 0.45 ? 'convert' : 'pass' });
    case 'mute': { const c = (a.cands || []).filter(x => !W.includes(x)); return (c.length && rnd() < 0.4) ? act({ target: pick(c) }) : act({ do: 'pass' }); }
    case 'loupblanc': { const c = W.filter(x => x !== id && g.alive[x]); return (c.length && rnd() < 0.4) ? act({ target: pick(c) }) : act({ do: 'pass' }); }
    case 'sorciere': {
      if (b.witch[g.night]) return act({ do: 'done' });
      b.witch[g.night] = 1;
      if (a.victim && a.heal && rnd() < 0.7) return act({ do: 'heal' });
      if (a.poison && g.night >= 2 && rnd() < 0.2) { const t = rank(b, S, others)[0]; if (t && (b.susp[t] || 0) >= 1.5) return act({ do: 'poison', target: t }); }
      return act({ do: 'done' });
    }
    case 'flute': {
      const c = a.cands || []; if (!c.length) return null;
      const x = pick(c), y = pick(c.filter(i => i !== x)); return act(y ? { a: x, b: y } : { a: x });
    }
  }
  return null;
}

/* ======================= PILOTE SERVEUR ======================= */
function canTalk(S, id) {
  const g = S.g; if (S.phase !== 'game' || !g || g.winner || !g.alive[id] || g.muted === id) return false;
  if (g.step === 'talk' || g.step === 'dayvote') return true;
  if (g.step === 'defense') return !!(g.def && g.def.cur === id);
  return false;
}
function schedSay(r, p, S, b, api) {
  if (p.sayTimer || !canTalk(S, p.id) || S.g.step === 'defense') return;
  if (!b.reply.length && b.n >= MAXSAY) return;
  const urgent = b.reply.length > 0 && b.rep < MAXREPLY;
  const ms = (urgent ? between(1500, 4500) : (humansAlive(S) > 0 ? between(7000, 28000) : between(1500, 5000))) * SPEED();
  p.sayTimer = setTimeout(() => { p.sayTimer = null; trySay(r, p, api); }, Math.max(30, ms));
  if (p.sayTimer.unref) p.sayTimer.unref();
}
function trySay(r, p, api) {
  if (r.closed || !r.players.has(p.id)) return;
  const S = E.pub(r), P = E.priv(r, p.id), b = brain(r.botMem, p.id);
  if (!canTalk(S, p.id) || S.g.step === 'defense') return;
  learn(b, p.id, S, P);
  const text = speak(b, p.id, S, P);
  if (text && api.say(r, p.id, text)) { b.said.add(text); b.n++; api.bc(r); }
  else { b.n++; if (b.reply.length) b.reply.length = 0; }
}
function fire(r, p, key, api) {
  p.botTimer = null; if (r.closed || !r.players.has(p.id)) return;
  if (api.calm && !api.calm(r)) {                                                // la narration / la cinématique des joueurs n'est pas finie : le robot attend (jamais d'action par-dessus la voix du Narrateur)
    p.botTimer = setTimeout(() => fire(r, p, key, api), 300); if (p.botTimer.unref) p.botTimer.unref(); return;
  }
  const S = E.pub(r), P = E.priv(r, p.id), pl = plan(S, P, p.id);
  if (!pl || pl + '|' + actKey(S, P, p.id) !== key) return kick(r, api);       // l'état a changé entre-temps
  p.botFired = key;
  const b = brain(r.botMem, p.id), msg = makeAct(b, p.id, S, P, pl, r.botMem);
  if (!msg) return;
  if (pl === 'tovote') { const l = pick(T.chief); if (api.say(r, p.id, l)) b.said.add(l); }
  /* Parole à VOIX HAUTE : un robot ne parle (voix de synthèse chez les joueurs) que lorsqu'il a la parole : son tour de débat ou sa défense.
     Il garde ensuite la parole le temps de dire sa phrase (estimation), pour que personne ne soit coupé ; ses autres messages restent écrits. */
  let hold = 0;
  if (pl === 'pass') { const t = speak(b, p.id, S, P); if (t && api.say(r, p.id, t, { voice: true })) { b.said.add(t); b.n++; hold = voiceMs(t); } }
  if (pl === 'act:defense') { const l = lineFor('def', b, p.id, S, P); if (l && api.say(r, p.id, l, { voice: true })) { b.said.add(l); hold = voiceMs(l); } }
  if (hold > 0 && humansIn(r).length) {
    const wait = Math.max(30, Math.round(hold * SPEED()));
    p.botKeyAt = Date.now() + wait;                                              // le filet de sécurité de kick() ne doit pas relancer pendant qu'il parle
    api.bc(r);
    const tm = setTimeout(() => {
      if (r.closed || !r.players.has(p.id)) return;
      const done = pl === 'pass' ? (r.speaker === p.id && E.passFloor(r, p.id)) : E.act(r, p.id, msg);
      if (done) api.bc(r);
    }, wait);
    if (tm.unref) tm.unref();
    return;
  }
  let ok = false;
  if (msg.t === 'vote') ok = api.vote(r, p.id, msg.target);
  else if (msg.t === 'tovote') ok = r.chief === p.id && E.toVote(r);
  else if (msg.t === 'speak') ok = E.giveFloor(r, p.id, msg.id);
  else if (msg.t === 'pass') ok = E.passFloor(r, p.id);
  else ok = E.act(r, p.id, msg);
  if (!ok) return;
  if (pl === 'act:dayvote') {                                                   // il annonce son vote avec sa raison
    const l = lineFor('vote', b, p.id, S, P, msg.target);
    if (l) setTimeout(() => { if (!r.closed && api.say(r, p.id, l)) api.bc(r); }, Math.max(30, between(700, 2000) * SPEED())).unref();
  }
  api.bc(r);
}
function kick(r, api) {
  if (!r || r.closed) return;
  const bots = [...r.players.values()].filter(p => p.bot && !p.left);
  if (!bots.length) return;
  const S = E.pub(r), now = Date.now(); r.botMem = r.botMem || {};
  for (const p of bots) {
    const P = E.priv(r, p.id), b = brain(r.botMem, p.id);
    if (S.phase === 'game' && S.g) learn(b, p.id, S, P);
    const pl = plan(S, P, p.id);
    if (!pl) { p.botKey = null; clearTimeout(p.botTimer); p.botTimer = null; }
    else {
      const key = pl + '|' + actKey(S, P, p.id);
      if (p.botKey !== key) {
        p.botKey = key; p.botKeyAt = now; p.botFired = null; clearTimeout(p.botTimer);
        p.botTimer = setTimeout(() => fire(r, p, key, api), delayFor(pl, S)); if (p.botTimer.unref) p.botTimer.unref();
      } else if (p.botFired === key && now - p.botKeyAt > 15000 * SPEED() + 3000) {   // filet de sécurité : l'action n'a pas abouti, on réessaie
        p.botFired = null; p.botKeyAt = now; clearTimeout(p.botTimer);
        p.botTimer = setTimeout(() => fire(r, p, key, api), 300); if (p.botTimer.unref) p.botTimer.unref();
      }
    }
    if (S.phase === 'game' && S.g) schedSay(r, p, S, b, api);
  }
  if (!r.botTick) { r.botTick = setInterval(() => kick(r, api), Math.max(300, 4000 * SPEED())); if (r.botTick.unref) r.botTick.unref(); }
}

// Pour les tests : un « joueur humain » automatique qui joue avec la même logique, depuis (S, P) reçus du serveur
function auto(S, P, id, mem) {
  const b = brain(mem, id), pl = plan(S, P, id);
  if (S.phase === 'game' && S.g) learn(b, id, S, P);
  return pl ? makeAct(b, id, S, P, pl, mem) : null;
}

module.exports = { NAMES, humansIn, addBot, removeBot, closeRoom, kick, brain, learn, speak, plan, actKey, makeAct, auto, canTalk, claimOf };
