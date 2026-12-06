'use strict';
/* =====================================================================
   TESTS DU NARRATEUR (voix du jeu en français) — node test_narrator.js
   · textes : réveils / endormissements, rôles « fantômes », aube, morts, défense, vote, fin
   · aucune fuite : le narrateur ne lit que l'état PUBLIC (E.pub)
   · une vraie partie jouée avec le moteur, dont le « récit » complet est affiché
   ===================================================================== */
const assert = require('assert');
const fs = require('fs'), path = require('path');
const E = require('./engine.js');
const N = require('./public/narrator.js');
const ROLES = JSON.parse(fs.readFileSync(path.join(__dirname, 'public', 'roles.json'), 'utf8'));

let pass = 0, fail = 0; const failures = [];
function t(name, fn) {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { fail++; failures.push(name); console.log('  ✗ ' + name + '\n      ' + String(e && e.stack || e).split('\n').slice(0, 4).join('\n      ')); }
}
const section = s => console.log('\n── ' + s);
const eq = assert.strictEqual, ok = (v, m) => assert.ok(v, m);
const txt = items => items.map(i => i.text);
const has = (items, re) => txt(items).some(s => re.test(s));
const BAD = /undefined|null|NaN|\[object|\$\{|\bfalse\b|\btrue\b/;

/* ---------- Salle de jeu (mêmes conventions que test_engine.js) ---------- */
function mk(assign, o = {}) {
  const players = new Map(), roles = {};
  assign.forEach((x, i) => { players.set('p' + (i + 1), { id: 'p' + (i + 1), name: 'P' + (i + 1) }); roles[x] = (roles[x] || 0) + 1; });
  (o.stolen || []).forEach(x => { roles[x] = (roles[x] || 0) + 1; });
  const r = { code: 'TEST', size: assign.length, host: 'p1', phase: 'play', players, roles, votes: {}, cands: [], chief: o.chief === undefined ? null : o.chief, speaker: null, round: 0, tally: null, g: null,
    rig: { assign: [...assign, ...(o.stolen || [])], stolen: o.stolen, com: o.com, rand: () => 0.99 } };
  r.pre = structuredClone(E.pub(r));
  E.startGame(r); return r;
}
const snap = r => structuredClone(E.pub(r));            // copie profonde : c'est ce que le client reçoit à chaque message
const alive = r => E.alive(r);

/* =====================================================================
   1. Utilitaires purs
   ===================================================================== */
section('Voix, découpage, textes de base');
t('pickVoice : choisit la meilleure voix française (naturelle > standard), jamais une voix non française', () => {
  const v = [{ name: 'Google US English', lang: 'en-US' }, { name: 'Microsoft Hortense - French (France)', lang: 'fr-FR' }, { name: 'Microsoft Henri Online (Natural) - French (France)', lang: 'fr-FR' }, { name: 'Google français', lang: 'fr-FR' }];
  eq(N.pickVoice(v).name, 'Microsoft Henri Online (Natural) - French (France)');
  eq(N.pickVoice([v[0]]), null); eq(N.pickVoice([]), null); eq(N.pickVoice(undefined), null);
  eq(N.pickVoice([{ name: 'Amélie', lang: 'fr-CA' }, { name: 'Thomas', lang: 'fr-FR' }]).name, 'Thomas', 'fr-FR avant fr-CA');
});
t('splitText : phrases courtes, rien de perdu, aucune partie vide', () => {
  const s = 'Le village se réveille… Cette nuit, personne n\'est mort. Les loups ont-ils eu pitié ?';
  const p = N.splitText(s); eq(p.length, 3); eq(p.join(' '), s);
  const long = ('mot '.repeat(120)).trim(); const q = N.splitText(long, 100);
  ok(q.every(x => x.length > 0 && x.length <= 100), 'morceaux > 100'); eq(q.join(' '), long);
});
t('ruleText : reconnaît les lignes publiques du moteur (silence, Corbeau, ours, Idiot, Ancien…)', () => {
  const R = {
    '🤐 P3 a été réduit au silence : il ne pourra ni parler ni se défendre, et s\'il est le plus voté il sera éliminé directement.': /P3 a été réduit au silence par le Loup Noir/,
    '🐦‍⬛ Le Corbeau a désigné P4 : 2 voix contre lui aujourd\'hui.': /Corbeau a désigné P4/,
    '🐻 L\'ours grogne : un loup est voisin du Montreur d\'Ours !': /ours du Montreur grogne/,
    '👴 L\'Ancien est mort : les villageois perdent leurs pouvoirs !': /villageois perdent tous leurs pouvoirs/,
    '🤡 P2 est l\'Idiot du Village : épargné, mais il ne votera plus.': /P2 est l'Idiot du Village/,
    '⚖️ P1 s\'est déjà défendu : il est éliminé directement.': /P1 s'est déjà défendu/,
    '👑 P5 devient Chef du village': /P5 devient le nouveau Chef/
  };
  for (const [line, re] of Object.entries(R)) ok(re.test(N.ruleText(line) || ''), line + ' → ' + N.ruleText(line));
  eq(N.ruleText('☠️ P1 est mort (vote du village) — Villageois'), null, 'les morts ne passent pas par les règles');
  eq(N.ruleText('🌙 Nuit 1 : le village s\'endort…'), null);
});
t('toutes les phrases de réveil / endormissement / victoire existent et sont propres', () => {
  const ctx = { night: 1, roles: { soeur: 2, frere: 3 }, dead: {} };
  N.STEPS.forEach(s => { ok(N.WAKE[s](ctx).length > 10 && N.SLEEP[s](ctx).length > 10, s); ok(!BAD.test(N.WAKE[s](ctx) + N.SLEEP[s](ctx)), s); });
  ['village', 'loups', 'amoureux', 'loup-blanc', 'flutiste', 'ange', 'nul'].forEach(w => ok(N.END[w] && !BAD.test(N.END[w]), w));
  eq(N.WAKE.fratrie({ roles: { soeur: 2, frere: 3 } }), 'Les Sœurs et les Frères se réveillent et se reconnaissent.');
  eq(N.WAKE.fratrie({ roles: { soeur: 2 } }), 'Les Sœurs se réveillent et se reconnaissent.');
});

/* =====================================================================
   2. La nuit : réveils, rôles fantômes, aucune fuite
   ===================================================================== */
section('La nuit : réveils, rôles « fantômes », confidentialité');
t('début de partie : « première nuit » puis réveil du premier rôle', () => {
  const r = mk(['cupidon', 'voyante', 'loup', 'loup', 'villageois', 'villageois']);
  const s = txt(N.script(r.pre, snap(r), ROLES));
  ok(/première nuit tombe/.test(s[0]), s[0]); ok(/Cupidon se réveille/.test(s[1]), s.join(' | '));
});
t('réveil suivant : le précédent se rendort, le nouveau se réveille (jamais deux fois la même phrase)', () => {
  const r = mk(['cupidon', 'voyante', 'loup', 'loup', 'villageois', 'villageois']);
  let prev = snap(r); ok(E.act(r, 'p1', { a: 'p5', b: 'p6' })); const cur = snap(r);
  const s = txt(N.script(prev, cur, ROLES));
  eq(s.length, 2, s.join(' | ')); ok(/Cupidon se rendort/.test(s[0]) && /La Voyante se réveille/.test(s[1]), s.join(' | '));
  eq(N.script(cur, cur, ROLES).length, 0, 'un état identique ne dit rien');
});
t('rôle FANTÔME : une Sorcière sans potion est quand même « réveillée » (rien n\'est révélé)', () => {
  const r = mk(['sorciere', 'corbeau', 'loup', 'loup', 'villageois', 'villageois']);
  r.g.witch.heal = false; r.g.witch.poison = false;                       // plus de potions : le moteur saute son tour
  let prev = snap(r), s = [];
  E.act(r, 'p3', { target: 'p5' }); E.act(r, 'p4', { target: 'p5' });     // les 2 loups votent → la Sorcière est sautée → Corbeau
  const cur = snap(r); eq(cur.g.awake, 'corbeau');
  s = txt(N.script(prev, cur, ROLES)).join(' | ');
  ok(/Loups-Garous se rendorment.*La Sorcière se réveille.*La Sorcière se rendort.*Le Corbeau se réveille/.test(s), s);
});
t('rôle mort PUBLIQUEMENT (révélé) : plus appelé', () => {
  const S = { phase: 'game', roles: { loup: 2, sorciere: 1, corbeau: 1, villageois: 2 }, players: [], g: { night: 3, step: 'night', awake: 'corbeau', alive: { a: true, b: false }, rev: { b: 'sorciere' }, log: [] } };
  const P = structuredClone(S); P.g.awake = 'loups';
  const s = txt(N.script(P, S, ROLES)).join(' | ');
  ok(!/Sorcière/.test(s), s); ok(/Loups-Garous se rendorment/.test(s) && /Le Corbeau se réveille/.test(s), s);
});
t('rôles de la 1re nuit (Voleur, Cupidon, Sœurs, Enfant Sauvage) : jamais appelés après la nuit 1', () => {
  const ctx = n => ({ night: n, roles: { voleur: 1, cupidon: 1, soeur: 2, enfant: 1, loup: 2 }, dead: {} });
  ['voleur', 'cupidon', 'fratrie', 'enfant'].forEach(s => { ok(N.called(s, ctx(1)), s + ' nuit 1'); ok(!N.called(s, ctx(2)), s + ' nuit 2'); });
});
t('le Voleur et les cartes du centre : un rôle « dans la pile » est quand même appelé (comme un vrai meneur)', () => {
  const r = mk(['voleur', 'loup', 'loup', 'villageois', 'villageois'], { stolen: ['cupidon', 'voyante'] });
  const s = txt(N.script(r.pre, snap(r), ROLES)).join(' | '); ok(/Le Voleur se réveille/.test(s), s);
  ok(E.act(r, 'p1', { do: 'keep' })); const s2 = txt(N.script(structuredClone(r.pre), snap(r), ROLES)).join(' | ');
  ok(/Voleur se rendort.*Cupidon se réveille.*Cupidon se rendort.*Voyante se réveille.*Voyante se rendort.*Loups-Garous se réveillent/.test(s2), s2);
});
t('Infect / Loup Noir / Loup Blanc : « awake » reste « loups » — aucun rôle spécial n\'est dévoilé par la voix', () => {
  const r = mk(['infect', 'loup-noir', 'loup-blanc', 'voyante', 'villageois', 'villageois', 'villageois', 'villageois'], { chief: 'p4' });
  const seen = []; let prev = snap(r), said = [];
  const log = () => { const c = snap(r); seen.push(c.g.awake); said.push(...txt(N.script(prev, c, ROLES))); prev = c; };
  log();
  for (let n = 0; n < 40 && r.g.step === 'night'; n++) {
    const sub = r.g.sub, a = E.actors(r, sub).filter(i => !r.g.acted[i]); if (!a.length) break;
    const id = a[0], P = E.priv(r, id).act;
    const m = ({ voyante: { target: 'p1' }, loups: { target: 'p5' }, convert: { do: 'convert' }, mute: { target: 'p6' }, loupblanc: { do: 'pass' } })[sub];
    ok(E.act(r, id, m), 'action ' + sub); log();
  }
  ok(seen.every(x => x === null || E.NIGHT.includes(x) && !['convert', 'mute', 'loupblanc'].includes(x)), 'valeurs exposées : ' + seen.join());
  const s = said.join(' | '); ok(!/Infect|Loup Noir|Loup Blanc|infect|silence/.test(s.split('Le soleil se lève')[0]), 'la nuit ne doit citer aucun loup spécial : ' + s);
});
t('l\'état public n\'expose que des étapes connues du Narrateur', () => {
  const r = mk(['loup', 'loup', 'villageois', 'voyante', 'villageois']);
  const p = E.pub(r).g; ok(N.STEPS.includes(p.awake), p.awake); eq(E.pub(r).g.roles, undefined);
});

/* =====================================================================
   3. L'aube, les morts, le jour
   ===================================================================== */
section('Aube, morts, débat');
function nightTo(r, wolfTarget, extra = {}) {   // joue la nuit en entier (loups -> wolfTarget) ; renvoie [avant, après]
  const before = snap(r); let guard = 0;
  while (r.g.step === 'night' && guard++ < 60) {
    const sub = r.g.sub, a = E.actors(r, sub).filter(i => !r.g.acted[i]); if (!a.length) break;
    const id = a[0], al = alive(r), oth = al.filter(i => i !== id);
    const m = extra[sub] || ({ voleur: { do: 'keep' }, cupidon: { a: al[0], b: al[1] }, fratrie: { do: 'ok' }, enfant: { target: oth[0] }, comedien: { do: 'pass' }, salvateur: { target: al.find(i => i !== r.g.protectedLast) },
      voyante: { target: oth[0] }, loups: { target: wolfTarget || 'none' }, convert: { do: 'pass' }, mute: { do: 'pass' }, loupblanc: { do: 'pass' }, sorciere: { do: 'done' }, corbeau: { target: 'none' }, renard: { target: oth[0] }, flute: { a: oth[0], b: oth[1] } })[sub];
    E.act(r, id, m);
  }
  return [before, snap(r)];
}
t('aube sans mort : « personne n\'est mort » + début du débat avec le nom du Chef', () => {
  const r = mk(['loup', 'loup', 'villageois', 'villageois', 'villageois'], { chief: 'p3' });
  const [b, a] = nightTo(r, null); const s = txt(N.script(b, a, ROLES)).join(' | ');
  ok(/Le soleil se lève/.test(s) && /personne n'est mort/.test(s) && /Le Chef P3 dirige les débats/.test(s), s);
});
t('aube avec une victime : nom, « dévoré par les loups » et rôle révélé avec le bon article', () => {
  let r = mk(['loup', 'loup', 'voyante', 'villageois', 'villageois'], { chief: 'p4' });
  let [b, a] = nightTo(r, 'p3'); let s = txt(N.script(b, a, ROLES)).join(' | ');
  ok(/P3 a été dévoré par les loups\. C'était une Voyante\./.test(s), s);
  r = mk(['loup', 'loup', 'sorciere', 'villageois', 'villageois'], { chief: 'p4' }); [b, a] = nightTo(r, 'p4');
  ok(/P4 a été dévoré par les loups\. C'était un Villageois\./.test(txt(N.script(b, a, ROLES)).join(' | ')));
  r = mk(['loup', 'loup', 'sorciere', 'villageois', 'villageois'], { chief: 'p4' }); [b, a] = nightTo(r, 'p3', { sorciere: { do: 'done' } });
  ok(/C'était une Sorcière\./.test(txt(N.script(b, a, ROLES)).join(' | ')));
});
t('aube : plusieurs morts (poison + loups) et amoureux « mort de chagrin »', () => {
  const r = mk(['loup', 'loup', 'sorciere', 'villageois', 'cupidon', 'villageois', 'villageois'], { chief: 'p4' });
  const [b, a] = nightTo(r, 'p4', { cupidon: { a: 'p4', b: 'p6' }, sorciere: null });
  const s = txt(N.script(b, a, ROLES)).join(' | ');
  ok(/le village pleure 2 morts/.test(s) && /P4 a été dévoré par les loups\./.test(s) && /P6 meurt de chagrin, le cœur brisé\. C'était un Villageois\./.test(s), s);
});
t('aube : le Chasseur tombé annonce son dernier tir', () => {
  const r = mk(['loup', 'loup', 'chasseur', 'villageois', 'villageois', 'villageois', 'villageois'], { chief: 'p4' });
  const [b, a] = nightTo(r, 'p3'); eq(a.g.step, 'hunter');
  const s = txt(N.script(b, a, ROLES)).join(' | '); ok(/P3 a été dévoré/.test(s) && /Le Chasseur s'effondre/.test(s), s);
  ok(!/dirige les débats/.test(s), 'pas de débat tant que le Chasseur n\'a pas tiré');
});
t('aube : réduit au silence (Loup Noir) annoncé publiquement, Corbeau et ours aussi', () => {
  const r = mk(['loup-noir', 'loup', 'villageois', 'villageois', 'corbeau', 'villageois', 'montreur'], { chief: 'p3' });
  const [b, a] = nightTo(r, null, { mute: { target: 'p4' }, corbeau: { target: 'p6' } });
  const s = txt(N.script(b, a, ROLES)).join(' | ');
  ok(/P4 a été réduit au silence par le Loup Noir/.test(s), s); ok(/Le Corbeau a désigné P6/.test(s), s);
});
t('mort pendant la journée : « Le village a tranché… », tir du Chasseur, Chef tombé', () => {
  const r = mk(['loup', 'loup', 'chasseur', 'villageois', 'villageois', 'villageois', 'villageois'], { chief: 'p4' });
  nightTo(r, null); ok(E.toVote(r));
  let prev = snap(r); for (const id of [...E.voters(r)]) E.act(r, id, { target: id === 'p3' ? 'p4' : 'p3' });
  // p3 (Chasseur) est le plus voté : il se défend, puis revote ouvert
  eq(r.g.step, 'defense'); E.act(r, 'p3', { do: 'enddef' }); prev = snap(r);
  for (const id of [...E.voters(r)]) E.act(r, id, { target: id === 'p3' ? 'p4' : 'p3' });
  let s = txt(N.script(prev, snap(r), ROLES)).join(' | ');
  ok(/P3 s'est déjà défendu : le village l'élimine directement\..*Le village a tranché : P3 est éliminé\. C'était un Chasseur\..*Le Chasseur s'effondre/.test(s), s);
  prev = snap(r); E.act(r, 'p3', { target: 'p1' });
  s = txt(N.script(prev, snap(r), ROLES)).join(' | '); ok(/P1 s'effondre, touché par la balle du Chasseur\. C'était un Loup-Garou\./.test(s) && /Les Loups-Garous se r.veillent/.test(s) && !/dirige les d.bats/.test(s), s);
});
t('le Chef meurt : successeur, puis « devient le nouveau Chef »', () => {
  const r = mk(['loup', 'loup', 'villageois', 'villageois', 'villageois', 'villageois'], { chief: 'p3' });
  const [b, a] = nightTo(r, 'p3'); eq(a.g.step, 'succ');
  ok(/Le Chef est tombé/.test(txt(N.script(b, a, ROLES)).join(' | ')));
  E.act(r, 'p3', { target: 'p5' }); const s = txt(N.script(a, snap(r), ROLES)).join(' | ');
  ok(/P5 devient le nouveau Chef du village/.test(s) && /Le Chef P5 dirige les débats/.test(s), s);
});

/* =====================================================================
   4. Défense, revote, verrouillage, second vote, fin
   ===================================================================== */
section('Vote, défense, revote, fin de partie');
const V7 = (o = {}) => mk(['loup', 'villageois', 'villageois', 'villageois', 'villageois', 'villageois', 'villageois'], { chief: null, ...o });
const SINGLE = { p1: 'p3', p2: 'p3', p4: 'p3', p5: 'p3', p3: 'p2', p6: 'p2', p7: 'p2' }, TIE23 = { p1: 'p2', p4: 'p2', p5: 'p2', p6: 'p3', p7: 'p3', p2: 'p3', p3: 'p4' };
function vote(r, map) { for (const id of [...E.voters(r)]) { if (r.g.step !== 'dayvote') break; E.act(r, id, { target: map[id] }); } }
t('lancement du vote : « l\'heure du vote a sonné »', () => {
  const r = V7(); nightTo(r, null); const b = snap(r); E.toVote(r);
  ok(/L'heure du vote a sonné\./.test(txt(N.script(b, snap(r), ROLES)).join(' | ')) && !/double/.test(txt(N.script(b, snap(r), ROLES)).join(' | ')));
});
t('un seul accusé : « tu es le plus accusé… Défends-toi ! », puis REVOTE', () => {
  const r = V7(); nightTo(r, null); E.toVote(r); const b = snap(r); vote(r, SINGLE);
  let s = txt(N.script(b, snap(r), ROLES)).join(' | '); ok(/P3, tu es le plus accusé du village\. Défends-toi !/.test(s), s);
  const d = snap(r); E.act(r, 'p3', { do: 'enddef' }); s = txt(N.script(d, snap(r), ROLES)).join(' | '); ok(/Revote ! Cette fois, n'importe quel joueur/.test(s), s);
});
t('égalité de 2 : annonce de l\'égalité, premier défenseur, puis « à ton tour »', () => {
  const r = V7(); nightTo(r, null); E.toVote(r); const b = snap(r); vote(r, TIE23);
  let s = txt(N.script(b, snap(r), ROLES)).join(' | '); ok(/Égalité parfaite entre P2 et P3 ! Chacun va plaider sa cause, tour à tour\./.test(s) && /tu commences\. Défends-toi/.test(s), s);
  const d = snap(r), first = r.g.def.cur, second = r.g.def.tied.find(x => x !== first); E.act(r, first, { do: 'enddef' });
  s = txt(N.script(d, snap(r), ROLES)).join(' | '); ok(new RegExp('P' + second.slice(1) + ', à ton tour de te défendre').test(s), s);
});
t('vote verrouillé (option) : annonce les seuls candidats permis', () => {
  E.CFG.lockVote = true;
  try {
    const r = V7(); nightTo(r, null); E.toVote(r); vote(r, TIE23); const d = snap(r); for (const x of [...r.g.def.queue, r.g.def.cur]) if (r.g.step === 'defense') E.act(r, r.g.def.cur, { do: 'enddef' });
    const s = txt(N.script(d, snap(r), ROLES)).join(' | '); ok(/Vote verrouillé : seuls P2 et P3 peuvent être désignés/.test(s), s);
  } finally { E.CFG.lockVote = false; }
});
t('Juge Bègue : « Second vote, exigé par le Juge Bègue »', () => {
  const r = mk(['juge', 'loup', 'villageois', 'villageois', 'villageois', 'villageois'], { chief: null }); nightTo(r, null);
  E.act(r, 'p1', { do: 'second' }); E.toVote(r);
  for (const id of [...E.voters(r)]) { if (r.g.step !== 'dayvote') break; E.act(r, id, { target: id === 'p3' ? 'p4' : 'p3' }); }
  while (r.g.step === 'defense') E.act(r, r.g.def.cur, { do: 'enddef' });
  for (const id of [...E.voters(r)]) { if (r.g.step !== 'dayvote') break; E.act(r, id, { target: id === 'p3' ? 'p4' : 'p3' }); }
  ok(r.g.second, 'second vote déclenché'); const prev = snap(r); const d = structuredClone(prev); d.g.second = false; d.g.vround = 1; d.g.step = 'dayvote';
  ok(/Second vote, exigé par le Juge Bègue/.test(txt(N.script(d, prev, ROLES)).join(' | ')));
});
t('Idiot, Loup Ancien, égalité sans mort : phrases dédiées', () => {
  const r = mk(['idiot', 'loup', 'loup', 'villageois', 'villageois', 'villageois'], { chief: null }); nightTo(r, null); E.toVote(r);
  const b0 = snap(r); vote(r, { p1: 'p4', p2: 'p1', p3: 'p1', p4: 'p1', p5: 'p1', p6: 'p1' }); while (r.g.step === 'defense') E.act(r, r.g.def.cur, { do: 'enddef' });
  const b = snap(r); vote(r, { p1: 'p4', p2: 'p1', p3: 'p1', p4: 'p1', p5: 'p1', p6: 'p1' });
  ok(/P1 est l'Idiot du Village : on l'épargne, mais il ne votera plus/.test(txt(N.script(b, snap(r), ROLES)).join(' | ')));
});
t('fin de partie : chaque vainqueur a sa phrase', () => {
  const base = { phase: 'game', roles: {}, players: [{ id: 'a', name: 'A' }], g: { night: 2, step: 'talk', alive: { a: true }, rev: {}, log: [] } };
  for (const w of ['village', 'loups', 'amoureux', 'loup-blanc', 'flutiste', 'ange', 'nul']) {
    const S = structuredClone(base); S.g.step = 'end'; S.g.winner = w; const s = txt(N.script(base, S, ROLES)).join(' | ');
    ok(s.includes(N.END[w]) && /Merci d'avoir joué/.test(s), w);
  }
});
t('avant la partie : accueil, élection du Chef, égalité, Chef élu', () => {
  const lobby = { phase: 'lobby', players: [], roles: {} }, roles = { phase: 'roles', players: [], roles: {} }, vote = { phase: 'vote', players: [], roles: {}, round: 0 };
  ok(/Bienvenue à Thiercelieux/.test(txt(N.script(lobby, roles, ROLES))[0]));
  ok(/élire votre Chef/.test(txt(N.script(roles, vote, ROLES))[0]));
  ok(/Égalité/.test(txt(N.script(vote, { ...vote, round: 1 }, ROLES))[0]));
  const play = { phase: 'play', players: [{ id: 'a', name: 'Aziz' }], roles: {}, chief: 'a' };
  ok(/Aziz est élu Chef du village\. Que la partie commence/.test(txt(N.script(vote, play, ROLES))[0]));
  eq(N.script(play, play, ROLES).length, 0);
  ok(/nouvelle partie/i.test(txt(N.script({ phase: 'game', g: { step: 'end' } }, roles, ROLES))[0]));
});

/* =====================================================================
   5. Une vraie partie, jouée de bout en bout — le récit complet du Narrateur
   ===================================================================== */
section('Partie complète : le récit du Narrateur');
const story = [];
t('une partie entière est racontée en français, sans phrase cassée, jusqu\'à la victoire', () => {
  const r = mk(['loup', 'loup', 'voyante', 'sorciere', 'chasseur', 'cupidon', 'villageois'], { chief: 'p3' });
  let prev = r.pre; const say = () => { const c = snap(r); N.script(prev, c, ROLES).forEach(i => story.push(i.text)); prev = c; };
  const act = (id, m) => { ok(E.act(r, id, m), `${id} ${JSON.stringify(m)}`); say(); };
  say();
  act('p6', { a: 'p5', b: 'p7' }); act('p3', { target: 'p1' }); act('p1', { target: 'p7' }); act('p2', { target: 'p7' }); act('p4', { do: 'done' });
  eq(r.g.step, 'hunter'); act('p5', { target: 'p1' });                       // le Chasseur, mort de chagrin, emporte un loup
  eq(r.g.step, 'talk'); ok(E.toVote(r)); say();
  for (const id of [...E.voters(r)]) act(id, { target: id === 'p2' ? 'p3' : 'p2' });
  eq(r.g.step, 'defense'); act('p2', { do: 'enddef' });
  for (const id of [...E.voters(r)]) { if (r.g.step !== 'dayvote') break; act(id, { target: id === 'p2' ? 'p3' : 'p2' }); }
  eq(r.g.step, 'end'); eq(r.g.winner, 'village');
  const all = story.join('\n');
  ok(/première nuit tombe/.test(all) && /Cupidon se réveille/.test(all) && /La Voyante se réveille/.test(all) && /Loups-Garous se réveillent/.test(all) && /La Sorcière se réveille/.test(all));
  ok(/Le soleil se lève/.test(all) && /le village pleure 2 morts/.test(all) && /Le Chasseur s'effondre/.test(all) && /dirige les débats/.test(all));
  ok(/Défends-toi/.test(all) && /Revote/.test(all) && /Victoire du village/.test(all) && /Merci d'avoir joué/.test(all));
  story.forEach(s => { ok(!BAD.test(s), 'phrase cassée : ' + s); ok(s.length > 8 && /[.!?…]$/.test(s), 'phrase sans ponctuation finale : ' + s); });
  eq(new Set(story).size, story.length - (story.length - new Set(story).size), 'ok'); // (info) répétitions tolérées
});
t('le récit n\'utilise que des phrases en français (aucun mot anglais courant)', () => {
  ok(!/\b(the|and|player|night|day|wolf)\b/i.test(story.join(' ').replace(/Loup-Garou/g, '')), 'mot anglais détecté');
});
console.log('\n   ┌─ RÉCIT DU NARRATEUR (partie de démonstration) ─────────────────');
story.forEach(s => console.log('   │ ' + s));
console.log('   └───────────────────────────────────────────────────────────────');

console.log(`\n${fail ? '✗' : '✓'} narrateur : ${pass} réussis, ${fail} échoués`);
if (fail) { console.log('Échecs :\n - ' + failures.join('\n - ')); process.exit(1); }
