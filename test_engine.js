'use strict';
/* =====================================================================
   TESTS DU MOTEUR — règles complètes + fuzz de parties entières
   Lancer :  node test_engine.js
   ===================================================================== */
const assert = require('assert');
const fs = require('fs'), path = require('path');
const E = require('./engine.js'); const N = require('./public/narrator.js');

let pass = 0, fail = 0; const failures = [];
function t(name, fn) {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { fail++; failures.push(name); console.log('  ✗ ' + name + '\n      ' + String(e && e.stack || e).split('\n').slice(0, 4).join('\n      ')); }
}
const section = s => console.log('\n── ' + s);
const eq = assert.strictEqual, ok = (v, m) => assert.ok(v, m);

/* ---------- Fabrique de salle (rôles imposés, hasard contrôlé) ---------- */
function mk(assign, o = {}) {
  const players = new Map();
  assign.forEach((_, i) => players.set('p' + (i + 1), { id: 'p' + (i + 1), name: 'P' + (i + 1) }));
  const r = {
    code: 'TEST', size: assign.length, host: 'p1', phase: 'play', players, roles: {}, votes: {}, cands: [],
    chief: o.chief === undefined ? null : o.chief, speaker: null, round: 0, tally: null, g: null,
    rig: { assign, stolen: o.stolen, com: o.com, rand: o.rand || (() => 0.99) }
  };
  E.startGame(r); return r;
}
const alive = r => E.alive(r);
const others = (r, id) => alive(r).filter(i => i !== id);

/* ---------- Politique de nuit par défaut : tout le monde « passe » ---------- */
const DEF = {
  voleur: r => [r.g.stolen.every(x => E.WOLFR.has(x)) ? { do: 'take', idx: 0 } : { do: 'keep' }],
  cupidon: r => { const a = alive(r); return [{ a: a[0], b: a[1] }]; },
  fratrie: () => [{ do: 'ok' }],
  enfant: (r, id) => [{ target: others(r, id)[0] }],
  comedien: () => [{ do: 'pass' }],
  salvateur: r => [{ target: alive(r).find(i => i !== r.g.protectedLast) }],
  voyante: (r, id) => [{ target: others(r, id)[0] }],
  loups: () => [{ target: 'none' }],
  convert: () => [{ do: 'pass' }],
  loupblanc: () => [{ do: 'pass' }],
  sorciere: () => [{ do: 'done' }],
  corbeau: () => [{ target: 'none' }],
  renard: (r, id) => [{ target: others(r, id)[0] }],
  flute: (r, id) => { const c = E.priv(r, id).act.cands; return [{ a: c[0], b: c[1] }]; }
};
// Joue toute la nuit ; `o[sub]` = (r, id) => [messages] pour imposer des choix
function night(r, o = {}) {
  const g = r.g; let guard = 0;
  while (g.step === 'night' && g.sub && guard++ < 100) {
    const s = g.sub, acts = E.actors(r, s).filter(i => !g.acted[i]);
    if (!acts.length) throw new Error('étape « ' + s + ' » bloquée : plus aucun acteur');
    for (const id of acts) {
      if (g.sub !== s || g.step !== 'night') break;
      for (const m of [].concat((o[s] || DEF[s])(r, id))) {
        if (g.sub !== s || g.step !== 'night') break;
        if (!E.act(r, id, m)) throw new Error(`action refusée : ${s} par ${id} ${JSON.stringify(m)}`);
      }
    }
  }
  if (guard >= 100) throw new Error('nuit infinie');
}
const wolvesKill = target => ({ loups: () => [{ target }] });
// Fait passer toutes les défenses (accusé unique ou égalité) : chaque accusé termine sa plaidoirie
function endDefenses(r) {
  let n = 0;
  while (r.g.step === 'defense' && n++ < 50) { const d = r.g.def; ok(E.act(r, d.cur, { do: 'enddef' }), 'fin de défense de ' + d.cur); }
}
// Revote (ouvert ou verrouillé) : mêmes préférences que `map`, ramenées aux candidats permis (jamais soi-même)
function revote(r, map) {
  const cand = r.g.rv || alive(r);
  for (const id of [...E.voters(r)]) {
    if (r.g.step !== 'dayvote') break;
    const want = map && map[id], tg = (want && cand.includes(want) && want !== id) ? want : cand.find(i => i !== id);
    ok(E.act(r, id, { target: tg }), `revote ${id}→${tg}`);
  }
}
// enchaîne défenses + revotes (ouvert puis éventuellement verrouillé) jusqu'à la fin du vote
function finishVote(r, map) {
  for (let n = 0; n < 8; n++) {
    endDefenses(r);
    if (r.g.step === 'dayvote' && r.g.vround > 0) revote(r, map); else break;
  }
}
function voteMap(r, map, o = {}) {
  if (r.g.step === 'talk') ok(E.toVote(r), 'toVote');
  eq(r.g.step, 'dayvote');
  for (const id of [...E.voters(r)]) { if (r.g.step !== 'dayvote') break; ok(E.act(r, id, { target: map[id] }), `vote ${id}→${map[id]}`); }
  if (o.stopAtDefense) return;
  finishVote(r, o.revote || map);
}
function voteAll(r, target) {
  if (r.g.step === 'talk') ok(E.toVote(r), 'toVote');
  const map = {};
  for (const id of [...E.voters(r)]) {
    if (r.g.step !== 'dayvote') break;
    const tg = id === target ? alive(r).find(i => i !== id) : target; map[id] = tg;
    ok(E.act(r, id, { target: tg }), `vote ${id}→${tg}`);
  }
  finishVote(r, map);
}
// tout le monde vote pour le suivant → égalité parfaite, personne ne meurt (sans Bouc ni Chef)
function voteNobody(r) {
  const a = alive(r), map = {}; a.forEach((id, i) => map[id] = a[(i + 1) % a.length]);
  voteMap(r, map);
}
const dead = (r, id) => !r.g.alive[id];

/* ====================================================================== */
section('Données : les 28 rôles');
const ROLES = JSON.parse(fs.readFileSync(path.join(__dirname, 'public', 'roles.json'), 'utf8'));
t('roles.json : ids uniques, camps valides', () => {
  eq(new Set(ROLES.map(r => r.id)).size, ROLES.length);
  ROLES.forEach(r => { ok(['village', 'loups', 'solo'].includes(r.camp), r.id); ok(r.name && r.icon, r.id); });
  eq(ROLES.length, 28);
});
const APP = fs.readFileSync(path.join(__dirname, 'public', 'app.js'), 'utf8');
t('app.js : chaque rôle a une description de pouvoir', () => {
  const m = APP.match(/const POW = \{([\s\S]*?)\n\};/); ok(m, 'bloc POW introuvable');
  const miss = ROLES.filter(r => !new RegExp("(^|[\\s,{])'?" + r.id.replace('-', '\\-') + "'?\\s*:").test(m[1])).map(r => r.id);
  eq(miss.join(','), '');
});
t('app.js : une interface pour chaque type d\'action du moteur', () => {
  const kinds = ['voleur', 'cupidon', 'fratrie', 'enfant', 'comedien', 'salvateur', 'voyante', 'loups', 'convert', 'loupblanc', 'sorciere', 'corbeau', 'renard', 'flute', 'hunter', 'succ', 'bouc', 'servante', 'tiebreak', 'defense', 'dayvote'];
  const miss = kinds.filter(k => !new RegExp("(case|===) '" + k + "'").test(APP)); eq(miss.join(','), '');
});

section('Validation de la composition');
t('validateLock : total, au moins un loup, au moins un non-loup, Voleur = +2 cartes', () => {
  const r = { size: 5, roles: { loup: 2, villageois: 3 } }; eq(E.validateLock(r), null);
  ok(E.validateLock({ size: 5, roles: { loup: 2, villageois: 2 } }));
  ok(E.validateLock({ size: 4, roles: { villageois: 4 } }), 'sans loup');
  ok(E.validateLock({ size: 4, roles: { loup: 4 } }), 'que des loups');
  ok(E.validateLock({ size: 5, roles: { voleur: 1, loup: 2, villageois: 2 } }), 'voleur : il manque 2 cartes');
  eq(E.validateLock({ size: 5, roles: { voleur: 1, loup: 2, villageois: 4 } }), null);
});

section('Nuit & loups');
t('les loups dévorent la victime désignée', () => {
  const r = mk(['loup', 'loup', 'villageois', 'villageois', 'villageois', 'villageois']);
  night(r, wolvesKill('p3')); ok(dead(r, 'p3')); eq(r.g.step, 'talk'); eq(r.g.rev.p3, 'villageois'); eq(E.winner(r), null);
});
t('les loups ne peuvent pas viser un loup ; « personne » est permis', () => {
  const r = mk(['loup', 'loup', 'villageois', 'villageois', 'villageois']);
  eq(E.act(r, 'p1', { target: 'p2' }), false); eq(E.act(r, 'p3', { target: 'p4' }), false);
  night(r); eq(alive(r).length, 5);
});
t('égalité entre loups : une seule victime parmi les cibles', () => {
  const r = mk(['loup', 'loup', 'villageois', 'villageois', 'villageois']);
  night(r, { loups: (r, id) => [{ target: id === 'p1' ? 'p3' : 'p4' }] });
  eq(alive(r).length, 4); ok(dead(r, 'p3') !== dead(r, 'p4'));
});
t('le rôle d\'un joueur n\'est révélé qu\'à sa mort', () => {
  const r = mk(['loup', 'loup', 'villageois', 'voyante', 'villageois']);
  const pub = JSON.stringify(E.pub(r)); ok(!pub.includes('voyante"') || !pub.includes('p4":"voyante'));
  eq(E.pub(r).g.rev.p4, undefined); eq(E.priv(r, 'p3').wolves, undefined); eq(E.priv(r, 'p1').wolves.length, 2);
});

section('Voyante, Sorcière, Salvateur, Chasseur');
t('Voyante : voit le vrai rôle', () => {
  const r = mk(['loup', 'voyante', 'villageois', 'villageois', 'villageois']);
  eq(E.act(r, 'p2', { target: 'p2' }), false);
  night(r, { voyante: () => [{ target: 'p1' }] }); eq(E.priv(r, 'p2').seen.role, 'loup');
});
t('Sorcière : sauve la victime, une seule fois', () => {
  const r = mk(['loup', 'loup', 'sorciere', 'villageois', 'villageois', 'villageois']);
  night(r, { ...wolvesKill('p4'), sorciere: () => [{ do: 'heal' }, { do: 'done' }] });
  ok(!dead(r, 'p4')); eq(r.g.witch.heal, false);
  voteNobody(r);
  night(r, { ...wolvesKill('p5'), sorciere: () => [{ do: 'done' }] }); ok(dead(r, 'p5'), 'plus de potion de vie');
});
t('Sorcière : voit la victime, peut empoisonner, les deux potions la même nuit', () => {
  const r = mk(['loup', 'loup', 'sorciere', 'villageois', 'villageois', 'villageois']);
  let seenVictim = null;
  night(r, { ...wolvesKill('p4'), sorciere: (r, id) => { seenVictim = E.priv(r, id).act.victim; return [{ do: 'heal' }, { do: 'poison', target: 'p5' }]; } });
  eq(seenVictim, 'p4'); ok(!dead(r, 'p4')); ok(dead(r, 'p5')); eq(r.g.witch.poison, false);
});
t('Sorcière : ne peut pas sauver s\'il n\'y a pas de victime, ni s\'empoisonner', () => {
  const r = mk(['loup', 'loup', 'sorciere', 'villageois', 'villageois', 'villageois']);
  night(r, { sorciere: (r, id) => { eq(E.act(r, id, { do: 'heal' }), false); eq(E.act(r, id, { do: 'poison', target: id }), false); return [{ do: 'done' }]; } });
});
t('Salvateur : protège ; jamais deux nuits de suite la même personne', () => {
  const r = mk(['salvateur', 'loup', 'loup', 'villageois', 'villageois', 'villageois']);
  night(r, { ...wolvesKill('p4'), salvateur: () => [{ target: 'p4' }] }); ok(!dead(r, 'p4'));
  voteNobody(r);
  eq(E.act(r, 'p1', { target: 'p4' }), false, 'même cible interdite'); ok(E.act(r, 'p1', { target: 'p5' }));
});
t('Chasseur : tué par les loups → tire', () => {
  const r = mk(['loup', 'loup', 'chasseur', 'villageois', 'villageois', 'villageois', 'villageois']);
  night(r, wolvesKill('p3')); eq(r.g.step, 'hunter'); eq(r.g.actor, 'p3');
  eq(E.act(r, 'p4', { target: 'p5' }), false, 'seul le chasseur tire'); eq(E.act(r, 'p3', { target: 'p3' }), false, 'pas de cible morte');
  ok(E.act(r, 'p3', { target: 'p1' })); ok(dead(r, 'p1')); eq(r.g.step, 'talk');
});
t('Chasseur : éliminé par le vote → tire', () => {
  const r = mk(['loup', 'loup', 'chasseur', 'villageois', 'villageois', 'villageois', 'villageois']);
  night(r); voteAll(r, 'p3'); eq(r.g.step, 'hunter'); ok(E.act(r, 'p3', { target: 'p2' })); ok(dead(r, 'p3') && dead(r, 'p2'));
});

section('Cupidon & Amoureux');
t('les amoureux meurent ensemble (chagrin)', () => {
  const r = mk(['cupidon', 'loup', 'villageois', 'villageois', 'villageois', 'villageois']);
  night(r, { cupidon: () => [{ a: 'p3', b: 'p4' }], ...wolvesKill('p3') });
  ok(dead(r, 'p3') && dead(r, 'p4')); eq(E.priv(r, 'p4').lover, 'p3');
});
t('amoureux loup + villageois : victoire des amoureux', () => {
  const r = mk(['cupidon', 'loup', 'villageois', 'villageois']);
  night(r, { cupidon: () => [{ a: 'p2', b: 'p3' }], ...wolvesKill('p1') });
  voteAll(r, 'p4'); eq(r.g.winner, 'amoureux');
});
t('Cupidon : deux joueurs différents, une seule fois (nuit 1)', () => {
  const r = mk(['cupidon', 'loup', 'villageois', 'villageois', 'villageois']);
  eq(E.act(r, 'p1', { a: 'p2', b: 'p2' }), false); ok(E.act(r, 'p1', { a: 'p2', b: 'p3' }));
  night(r); voteNobody(r); eq(E.actors(r, 'cupidon').length, 0, 'plus de Cupidon à la nuit 2');
});
t('amoureux dont l\'un est Chasseur : le chagrin déclenche son tir', () => {
  const r = mk(['cupidon', 'loup', 'villageois', 'chasseur', 'villageois', 'villageois']);
  night(r, { cupidon: () => [{ a: 'p3', b: 'p4' }], ...wolvesKill('p3') });
  eq(r.g.step, 'hunter'); eq(r.g.actor, 'p4'); ok(E.act(r, 'p4', { target: 'p2' })); ok(dead(r, 'p2'));
});

section('Petite Fille, Ancien, Idiot, Bouc Émissaire');
t('Petite Fille : peut espionner, risque d\'être repérée', () => {
  let r = mk(['petite-fille', 'loup', 'loup', 'villageois', 'villageois', 'villageois'], { rand: () => 0 });
  while (r.g.sub !== 'loups') { ok(E.act(r, 'p1', DEF[r.g.sub](r, 'p1')[0])); }
  ok(E.priv(r, 'p1').canSpy); ok(E.act(r, 'p1', { do: 'spy' })); eq(E.act(r, 'p1', { do: 'spy' }), false, 'une fois par nuit');
  ok(E.priv(r, 'p2').notes.some(n => n.includes('Petite Fille')), 'les loups la repèrent');
  r = mk(['petite-fille', 'loup', 'loup', 'villageois', 'villageois', 'villageois'], { rand: () => 0.99 });
  ok(E.act(r, 'p1', { do: 'spy' })); eq(E.priv(r, 'p2').notes.length, 0);
  eq(E.act(r, 'p4', { do: 'spy' }), false, 'un villageois ne peut pas espionner');
});
t('Ancien : survit à la 1re attaque, meurt à la 2e', () => {
  const r = mk(['ancien', 'loup', 'loup', 'villageois', 'villageois', 'villageois', 'villageois']);
  night(r, wolvesKill('p1')); ok(!dead(r, 'p1')); voteNobody(r);
  night(r, wolvesKill('p1')); ok(dead(r, 'p1'));
});
t('Ancien tué par le village : les villageois perdent leurs pouvoirs', () => {
  const r = mk(['ancien', 'voyante', 'loup', 'loup', 'villageois', 'villageois', 'villageois']);
  night(r); voteAll(r, 'p1'); ok(dead(r, 'p1')); ok(r.g.powersLost);
  eq(r.g.step, 'night'); eq(r.g.sub, 'loups', 'la Voyante ne se réveille plus');
});
t('Idiot du village : épargné au 1er vote mais ne vote plus, meurt au 2e', () => {
  const r = mk(['idiot', 'loup', 'loup', 'villageois', 'villageois', 'villageois']);
  night(r); voteAll(r, 'p1'); ok(!dead(r, 'p1')); ok(r.g.noVote.p1);
  night(r); ok(r.g.step === 'talk'); ok(E.toVote(r)); eq(E.act(r, 'p1', { target: 'p2' }), false, 'l\'Idiot ne vote plus');
  ok(!E.voters(r).includes('p1'));
  const map = {}; for (const id of [...E.voters(r)]) { map[id] = id === 'p1' ? 'p2' : 'p1'; E.act(r, id, { target: map[id] }); }
  finishVote(r, map); ok(dead(r, 'p1'));
});
t('Loup Ancien : survit au 1er vote du village', () => {
  const r = mk(['loup-ancien', 'loup', 'villageois', 'villageois', 'villageois', 'villageois']);
  night(r); voteAll(r, 'p1'); ok(!dead(r, 'p1')); night(r); voteAll(r, 'p1'); ok(dead(r, 'p1'));
});
// 6 joueurs : égalité p2/p3 au 1er tour, défenses, puis vote verrouillé 3-3 => le Bouc paie
const BOUC_VOTE = { p1: 'p2', p2: 'p3', p3: 'p2', p4: 'p3', p5: 'p4', p6: 'p5' }, BOUC_LOCK = { p1: 'p2', p2: 'p3', p3: 'p2', p4: 'p3', p5: 'p2', p6: 'p3' };
t('Bouc Émissaire : égalité (après défenses + vote verrouillé) → il meurt et désigne les votants du lendemain', () => {
  const r = mk(['bouc', 'loup', 'villageois', 'villageois', 'villageois', 'villageois'], { chief: null });
  night(r); voteMap(r, BOUC_VOTE, { revote: BOUC_LOCK });
  ok(dead(r, 'p1')); eq(r.g.step, 'bouc'); ok(E.act(r, 'p1', { ids: ['p2', 'p3'] }));
  night(r); ok(E.toVote(r)); eq(E.voters(r).join(), 'p2,p3'); eq(E.act(r, 'p4', { target: 'p2' }), false, 'p4 n\'a pas le droit de voter');
});
t('Bouc Émissaire : personne autorisé à voter → pas de blocage', () => {
  const r = mk(['bouc', 'loup', 'villageois', 'villageois', 'villageois', 'villageois'], { chief: null });
  night(r); voteMap(r, BOUC_VOTE, { revote: BOUC_LOCK });
  ok(E.act(r, 'p1', { ids: [] })); night(r); ok(E.toVote(r)); eq(r.g.step, 'night', 'le vote vide est résolu tout seul');
});

section('Voleur, Corbeau, Renard, Montreur d\'Ours');
t('Voleur : échange sa carte (nuit 1), 2 cartes face cachée', () => {
  const r = mk(['voleur', 'loup', 'loup', 'villageois', 'villageois'], { stolen: ['voyante', 'sorciere'] });
  eq(r.g.sub, 'voleur'); eq(E.priv(r, 'p1').act.cards.join(), 'voyante,sorciere');
  eq(E.act(r, 'p1', { do: 'take', idx: 5 }), false); ok(E.act(r, 'p1', { do: 'take', idx: 1 }));
  eq(r.g.roles.p1, 'sorciere'); eq(r.g.stolen[1], 'voleur'); eq(E.priv(r, 'p1').role, 'sorciere');
});
t('Voleur : peut garder sa carte, sauf si les 2 cartes sont des loups', () => {
  let r = mk(['voleur', 'loup', 'loup', 'villageois', 'villageois'], { stolen: ['voyante', 'sorciere'] });
  ok(E.act(r, 'p1', { do: 'keep' })); eq(r.g.roles.p1, 'voleur');
  r = mk(['voleur', 'loup', 'villageois', 'villageois', 'villageois'], { stolen: ['loup', 'loup-noir'] });
  ok(E.priv(r, 'p1').act.forced); eq(E.act(r, 'p1', { do: 'keep' }), false); ok(E.act(r, 'p1', { do: 'take', idx: 0 })); eq(r.g.roles.p1, 'loup');
});
t('Voleur : distribution réelle — le Voleur est toujours un joueur (jamais dans la pile)', () => {
  for (let k = 0; k < 300; k++) {
    const players = new Map(); for (let i = 1; i <= 6; i++) players.set('p' + i, { id: 'p' + i, name: 'P' + i });
    const r = { size: 6, host: 'p1', phase: 'play', players, roles: { voleur: 1, loup: 2, villageois: 5 }, votes: {}, cands: [], chief: 'p1', g: null };
    E.startGame(r); ok(Object.values(r.g.roles).includes('voleur'), 'voleur dans la pile'); eq(r.g.stolen.length, 2);
  }
});
t('Corbeau : +2 voix contre sa cible (au 1er tour) — sans lui ce serait une égalité', () => {
  const r = mk(['corbeau', 'loup', 'villageois', 'villageois', 'villageois'], { chief: null });
  night(r, { corbeau: () => [{ target: 'p5' }] });
  voteMap(r, { p1: 'p4', p2: 'p4', p3: 'p5', p4: 'p5', p5: 'p1' }, { stopAtDefense: true });
  eq(r.g.step, 'defense'); eq(r.g.def.tied.join(), 'p5', 'p5 seul accusé grâce au Corbeau'); eq(r.g.def.cur, 'p5');
});
t('Corbeau : sans cible, p4 et p5 sont à égalité (défense des deux, vote verrouillé)', () => {
  const r = mk(['corbeau', 'loup', 'villageois', 'villageois', 'villageois'], { chief: null });
  night(r); voteMap(r, { p1: 'p4', p2: 'p4', p3: 'p5', p4: 'p5', p5: 'p1' }, { stopAtDefense: true });
  eq(r.g.step, 'defense'); eq(r.g.def.tied.slice().sort().join(), 'p4,p5'); eq(r.g.def.fresh.length, 2, 'les deux se défendent'); eq(alive(r).length, 5);
});
t('Renard : flaire 3 joueurs, perd son pouvoir si aucun loup', () => {
  let r = mk(['renard', 'loup', 'villageois', 'villageois', 'villageois', 'villageois']);
  night(r, { renard: () => [{ target: 'p3' }] }); eq(E.priv(r, 'p1').fox.ok, true); voteNobody(r);
  eq(r.g.sub, 'loups'); night(r); voteNobody(r); ok(E.actors(r, 'renard').length === 1, 'garde son pouvoir');
  r = mk(['renard', 'loup', 'villageois', 'villageois', 'villageois', 'villageois']);
  night(r, { renard: () => [{ target: 'p5' }] }); eq(E.priv(r, 'p1').fox.ok, false); ok(r.g.renardLost);
  voteNobody(r); eq(E.actors(r, 'renard').length, 0, 'plus de flair');
});
t('Montreur d\'Ours : grogne si un loup est voisin', () => {
  let r = mk(['montreur', 'loup', 'villageois', 'villageois', 'villageois']); night(r);
  ok(r.g.log.some(l => l.includes('grogne')));
  r = mk(['villageois', 'montreur', 'villageois', 'villageois', 'loup', 'villageois']); night(r);
  ok(!r.g.log.some(l => l.includes('grogne')), 'pas de loup voisin → silence');
});

section('Sœurs, Frères, Servante, Enfant Sauvage, Comédien, Juge, Chevalier');
t('Sœurs : se reconnaissent la nuit 1 (toutes doivent confirmer)', () => {
  const r = mk(['soeur', 'soeur', 'loup', 'villageois', 'villageois', 'villageois']);
  eq(r.g.sub, 'fratrie'); eq(E.priv(r, 'p1').siblings.join(), 'p2'); eq(E.priv(r, 'p3').siblings, undefined);
  ok(E.act(r, 'p1', { do: 'ok' })); eq(r.g.sub, 'fratrie', 'attend p2'); ok(E.act(r, 'p2', { do: 'ok' })); eq(r.g.sub, 'loups');
});
t('Frères (3) : tous se reconnaissent', () => {
  const r = mk(['frere', 'frere', 'frere', 'loup', 'villageois', 'villageois']);
  eq(E.priv(r, 'p2').siblings.join(), 'p1,p3'); night(r); eq(r.g.step, 'talk');
});
t('Servante Dévouée : prend le rôle de l\'éliminé', () => {
  const r = mk(['servante', 'voyante', 'loup', 'loup', 'villageois', 'villageois', 'villageois']);
  night(r); voteAll(r, 'p2'); eq(r.g.step, 'servante'); eq(r.g.actor, 'p1'); ok(E.act(r, 'p1', { do: 'take' }));
  eq(r.g.roles.p1, 'voyante'); ok(dead(r, 'p2')); eq(r.g.rev.p2, 'servante'); eq(r.g.step, 'night');
});
t('Servante Dévouée : peut refuser', () => {
  const r = mk(['servante', 'voyante', 'loup', 'loup', 'villageois', 'villageois', 'villageois']);
  night(r); voteAll(r, 'p2'); ok(E.act(r, 'p1', { do: 'no' })); eq(r.g.roles.p1, 'servante'); eq(r.g.rev.p2, 'voyante');
});
t('Enfant Sauvage : devient loup quand son modèle meurt', () => {
  const r = mk(['enfant', 'villageois', 'loup', 'loup', 'villageois']);
  night(r, { enfant: () => [{ target: 'p2' }], ...wolvesKill('p2') });
  eq(r.g.roles.p1, 'loup'); ok(E.isWolf(r, 'p1')); ok(E.priv(r, 'p1').wolves.includes('p3'));
});
t('Enfant Sauvage : reste villageois tant que son modèle vit', () => {
  const r = mk(['enfant', 'villageois', 'loup', 'loup', 'villageois']);
  night(r, { enfant: () => [{ target: 'p2' }] }); eq(r.g.roles.p1, 'enfant'); eq(E.priv(r, 'p1').model, 'p2');
});
t('Comédien : joue un rôle parmi 3 cartes, chacune une seule fois', () => {
  const r = mk(['comedien', 'loup', 'loup', 'villageois', 'villageois', 'villageois'], { com: ['voyante', 'salvateur', 'corbeau'] });
  eq(E.priv(r, 'p1').act.cards.join(), 'voyante,salvateur,corbeau'); eq(E.act(r, 'p1', { do: 'pick', card: 'renard' }), false);
  ok(E.act(r, 'p1', { do: 'pick', card: 'voyante' })); eq(r.g.sub, 'voyante'); ok(E.act(r, 'p1', { target: 'p2' })); eq(r.g.seen.p1.role, 'loup');
  night(r); voteNobody(r);
  eq(E.priv(r, 'p1').act.cards.join(), 'salvateur,corbeau'); eq(E.act(r, 'p1', { do: 'pick', card: 'voyante' }), false);
});
t('Juge Bègue : exige un second vote (une fois)', () => {
  const r = mk(['juge', 'loup', 'villageois', 'villageois', 'villageois', 'villageois']);
  night(r); ok(E.priv(r, 'p1').canSecond); ok(E.act(r, 'p1', { do: 'second' })); eq(E.priv(r, 'p1').canSecond, false);
  voteAll(r, 'p3'); ok(dead(r, 'p3')); eq(r.g.step, 'dayvote'); ok(r.g.second); voteAll(r, 'p4'); ok(dead(r, 'p4')); eq(r.g.step, 'night');
  night(r); eq(E.priv(r, 'p1').canSecond, undefined, 'plus de second vote');
});
t('Chevalier à l\'Épée Rouillée : le 1er loup suivant meurt la nuit d\'après', () => {
  const r = mk(['chevalier', 'villageois', 'loup', 'villageois', 'loup', 'villageois', 'villageois']);
  night(r, wolvesKill('p1')); ok(dead(r, 'p1')); ok(!dead(r, 'p3'), 'pas immédiat'); voteNobody(r);
  night(r); ok(dead(r, 'p3'), 'le loup le plus proche (sens horaire) meurt'); ok(!dead(r, 'p5'));
});

section('Joueur de Flûte, Ange');
t('Joueur de Flûte : enchante 2 joueurs/nuit, gagne quand tous le sont', () => {
  const r = mk(['flutiste', 'loup', 'villageois', 'villageois', 'villageois']);
  night(r); eq(Object.keys(r.g.ench).length, 2); eq(r.g.step, 'talk'); voteNobody(r);
  night(r); eq(r.g.winner, 'flutiste');
});
t('Joueur de Flûte : les enchantés se connaissent', () => {
  const r = mk(['flutiste', 'loup', 'villageois', 'villageois', 'villageois']);
  night(r, { flute: () => [{ a: 'p3', b: 'p4' }] }); eq(E.priv(r, 'p3').ench.join(), 'p4'); eq(E.priv(r, 'p1').ench.join(), 'p3,p4');
});
t('Ange : gagne s\'il est éliminé au 1er vote', () => {
  const r = mk(['ange', 'loup', 'loup', 'villageois', 'villageois', 'villageois']); night(r); voteAll(r, 'p1'); eq(r.g.winner, 'ange');
});
t('Ange : gagne s\'il est tué la 1re nuit, mais pas la 2e', () => {
  let r = mk(['ange', 'loup', 'loup', 'villageois', 'villageois', 'villageois']); night(r, wolvesKill('p1')); eq(r.g.winner, 'ange');
  r = mk(['ange', 'loup', 'loup', 'villageois', 'villageois', 'villageois', 'villageois']); night(r); voteNobody(r); night(r, wolvesKill('p1'));
  ok(dead(r, 'p1')); eq(r.g.winner, null);
});

section('Loups spéciaux');
t('Loup Noir : réduit un joueur au silence (une seule fois par partie)', () => {
  const r = mk(['loup-noir', 'loup', 'villageois', 'villageois', 'villageois', 'villageois']);
  night(r, { mute: () => [{ target: 'p3' }] });
  eq(r.g.muted, 'p3'); ok(r.g.muteUsed); eq(E.actors(r, 'mute').length, 0, 'une seule fois');
  ok(r.g.log.some(l => l.includes('réduit au silence')));
});
t('Loup Noir : le joueur muet ne se défend pas et, s\'il est le plus voté, est éliminé directement', () => {
  const r = mk(['loup-noir', 'loup', 'villageois', 'villageois', 'villageois', 'villageois', 'villageois'], { chief: null });
  night(r, { mute: () => [{ target: 'p3' }] });
  ok(E.toVote(r)); for (const id of [...E.voters(r)]) ok(E.act(r, id, { target: id === 'p3' ? 'p4' : 'p3' }));
  ok(dead(r, 'p3'), 'tué sans défense'); ok(r.g.step !== 'defense', 'aucune défense'); eq(r.g.vround, 0);
});
t('Loup Noir : le muet à égalité avec un autre est quand même éliminé directement', () => {
  const r = mk(['loup-noir', 'loup', 'villageois', 'villageois', 'villageois', 'villageois'], { chief: null });
  night(r, { mute: () => [{ target: 'p3' }] });
  voteMap(r, { p1: 'p3', p2: 'p3', p4: 'p3', p3: 'p4', p5: 'p4', p6: 'p4' }, { stopAtDefense: true });
  // p3 et p4 à 3 voix : p3 muet => mort directe, personne ne se défend
  ok(dead(r, 'p3')); ok(!dead(r, 'p4')); ok(r.g.step !== 'defense');
});
t('Loup Noir : un muet révélé n\'est pas interrogé : la défense l\'ignore', () => {
  const r = mk(['loup-noir', 'loup', 'villageois', 'villageois', 'villageois', 'villageois', 'villageois'], { chief: null });
  night(r, { mute: () => [{ target: 'p3' }] });
  voteMap(r, { p1: 'p4', p2: 'p4', p3: 'p5', p4: 'p5', p5: 'p6', p6: 'p7', p7: 'p6' }, { stopAtDefense: true });
  ok(r.g.step === 'defense' && r.g.def.cur !== 'p3', 'p3 n\'est jamais défenseur');
});
t('Infect Père des Loups : infecte (garde son pouvoir) une seule fois', () => {
  const r = mk(['infect', 'loup', 'villageois', 'voyante', 'villageois', 'villageois', 'villageois']);
  night(r, { ...wolvesKill('p4'), convert: () => [{ do: 'convert' }] });
  ok(!dead(r, 'p4')); ok(E.isWolf(r, 'p4')); eq(r.g.roles.p4, 'voyante'); ok(E.priv(r, 'p4').wolves.includes('p1'));
  voteNobody(r); eq(E.actors(r, 'voyante').join(), 'p4', 'garde son pouvoir');
  eq(E.actors(r, 'convert').length, 0);
});
t('Infect : la Sorcière ne voit plus la victime infectée', () => {
  const r = mk(['infect', 'loup', 'sorciere', 'villageois', 'villageois', 'villageois']);
  let shown = 'x'; night(r, { ...wolvesKill('p4'), convert: () => [{ do: 'convert' }], sorciere: (r, id) => { shown = E.priv(r, id).act.victim; return [{ do: 'done' }]; } });
  eq(shown, null);
});
t('Salvateur : empêche aussi l\'infection', () => {
  const r = mk(['salvateur', 'infect', 'loup', 'villageois', 'villageois', 'villageois']);
  night(r, { ...wolvesKill('p4'), salvateur: () => [{ target: 'p4' }], convert: () => [{ do: 'convert' }] });
  ok(!E.isWolf(r, 'p4'));
});
t('Loup Blanc : tue un loup les nuits paires, gagne seul', () => {
  const r = mk(['loup-blanc', 'loup', 'villageois', 'villageois', 'villageois']);
  night(r, wolvesKill('p3')); eq(E.actors(r, 'loupblanc').length, 0, 'pas la nuit 1'); voteNobody(r);
  night(r, { ...wolvesKill('p4'), loupblanc: () => [{ target: 'p2' }] }); ok(dead(r, 'p2') && dead(r, 'p4')); eq(r.g.winner, null);
  voteNobody(r); night(r, wolvesKill('p5')); eq(r.g.winner, 'loup-blanc');
});
t('victoire des loups : tous les non-loups morts', () => {
  const r = mk(['loup', 'villageois', 'villageois']);
  const r2 = mk(['loup', 'villageois', 'villageois', 'villageois']);
  night(r2, wolvesKill('p2')); eq(r2.g.winner, null);             // 1 loup contre 2 villageois : la partie continue
  voteNobody(r2); night(r2, wolvesKill('p3')); eq(r2.g.winner, 'loups');   // 1 loup contre 1 villageois : les loups gagnent
  night(r, wolvesKill('p2')); eq(r.g.winner, 'loups');
});
t('parité : 1 loup + 1 survivant (n\'importe quel rôle) = victoire des loups', () => {
  for (const ro of ['villageois', 'voyante', 'chasseur', 'idiot']) {
    const r = mk(['loup', ro, 'villageois']); night(r, wolvesKill('p3'));
    eq(E.alive(r).length, 2, ro); eq(r.g.winner, 'loups', ro);
  }
});
t('parité : 1 loup + 1 survivant (n\'importe quel rôle, y compris l\'Ancien) = victoire des loups', () => {
  for (const ro of ['villageois', 'voyante', 'chasseur', 'idiot', 'ancien', 'sorciere', 'salvateur', 'montreur']) {
    const r = mk(['loup', ro, 'villageois']); night(r, wolvesKill('p3'));
    eq(E.alive(r).length, 2, ro); eq(r.g.winner, 'loups', ro);
  }
});
t('1 loup contre l\'Ancien (même avec sa 2e vie intacte) : les loups gagnent tout de suite', () => {
  const r = mk(['loup', 'ancien', 'villageois']);
  night(r, wolvesKill('p3')); eq(E.alive(r).length, 2); eq(r.g.ancienUsed, false); eq(r.g.winner, 'loups', 'plus aucune exception pour l\'Ancien');
});
t('1 loup + 1 survivant d\'un vote du jour : les loups gagnent aussi', () => {
  const r = mk(['loup', 'villageois', 'villageois', 'chasseur']);
  night(r, wolvesKill('p4')); ok(E.act(r, 'p4', { target: 'p3' }), 'le chasseur emporte p3'); eq(E.alive(r).length, 2); eq(r.g.winner, 'loups');
});
t('victoire du village : tous les loups morts', () => {
  const r = mk(['loup', 'villageois', 'villageois']); night(r); voteAll(r, 'p1'); eq(r.g.winner, 'village');
});
t('match nul : le Chasseur emporte le dernier loup', () => {
  const r = mk(['chasseur', 'loup']); night(r, wolvesKill('p1')); ok(E.act(r, 'p1', { target: 'p2' })); eq(r.g.winner, 'nul');
});

section('Chef du village');
t('le vote du Chef compte 1 voix, comme les autres (réglable : CFG.chiefVote)', () => {
  const r = mk(['villageois', 'loup', 'villageois', 'villageois', 'villageois'], { chief: 'p1' });
  // p3 : 1 (Chef) + 1 = 2 voix ; p4 : 2 voix -> égalité (le Chef n'a PAS de voix double)
  night(r); voteMap(r, { p1: 'p3', p2: 'p4', p3: 'p4', p4: 'p3', p5: 'p2' }, { stopAtDefense: true });
  eq(r.g.step, 'defense'); eq(r.g.def.fresh.slice().sort().join(), 'p3,p4', 'p3 et p4 sont à égalité (2 voix chacun)');
  const r2 = mk(['villageois', 'loup', 'villageois', 'villageois', 'villageois'], { chief: 'p1' });
  E.CFG.chiefVote = 2; try { night(r2); voteMap(r2, { p1: 'p3', p2: 'p4', p3: 'p4', p4: 'p3', p5: 'p2' }); } finally { E.CFG.chiefVote = 1; }
  ok(dead(r2, 'p3'), 'avec chiefVote=2 le Chef fait pencher la balance');
});
t('la voix de l\'Ancien compte 1 voix (réglable : CFG.ancienVote)', () => {
  const mkA = () => mk(['ancien', 'loup', 'villageois', 'villageois', 'villageois']);
  const map = { p1: 'p3', p2: 'p4', p3: 'p4', p4: 'p3', p5: 'p2' };   // p3 : Ancien + p4 = 2 ; p4 : p2 + p3 = 2 ; p2 : 1
  const r = mkA(); night(r); voteMap(r, map, { stopAtDefense: true });
  eq(r.g.step, 'defense'); eq(r.g.def.fresh.slice().sort().join(), 'p3,p4', 'Ancien = 1 voix : égalité 3 – 4');
  const r2 = mkA(); E.CFG.ancienVote = 2; try { night(r2); voteMap(r2, map, { stopAtDefense: true }); } finally { E.CFG.ancienVote = 1; }
  eq(r2.g.def.fresh.join(), 'p3', 'avec ancienVote=2 : p3 a 3 voix, p4 seulement 2');
});
t('premier jour : seulement 2 tours de parole, puis le vote démarre tout seul (les jours suivants : illimité)', () => {
  const r = mk(['villageois', 'loup', 'villageois', 'villageois', 'villageois'], { chief: 'p1' }); night(r);
  eq(r.g.step, 'talk'); eq(E.pub(r).talkLimit, 2);
  ok(E.giveFloor(r, 'p1', 'p3')); ok(E.passFloor(r, 'p3')); eq(r.g.step, 'talk', 'après 1 tour on continue');
  ok(E.giveFloor(r, 'p1', 'p4')); ok(E.passFloor(r, 'p4')); eq(r.g.step, 'dayvote', 'après 2 tours le vote commence');
  ok(!E.giveFloor(r, 'p1', 'p5'), 'plus de parole une fois le vote lancé');
}); 
 t('l\'Ancien éliminé PAR LE VOTE : les villageois perdent leurs pouvoirs (pas s\'il meurt autrement)', () => {
  const r = mk(['ancien', 'loup', 'voyante', 'villageois', 'villageois', 'sorciere']); night(r); voteAll(r, 'p1');
  ok(dead(r, 'p1')); ok(r.g.powersLost, 'pouvoirs perdus'); eq(E.actors(r, 'voyante').length, 0, 'la Voyante n\'a plus de pouvoir'); eq(E.actors(r, 'sorciere').length, 0, 'la Sorcière non plus');
  const r2 = mk(['ancien', 'loup', 'voyante', 'villageois', 'villageois', 'sorciere']); night(r2, wolvesKill('p1'));
  ok(!dead(r2, 'p1'), 'survit à la 1re attaque des loups'); ok(!r2.g.powersLost); voteNobody(r2); night(r2, wolvesKill('p1'));
  ok(dead(r2, 'p1'), 'meurt à la 2e attaque'); ok(!r2.g.powersLost, 'mort par les loups : le village garde ses pouvoirs');
});
t('égalité : le Chef tranche', () => {
  const r = mk(['villageois', 'loup', 'villageois', 'villageois', 'villageois'], { chief: 'p1' });
  night(r); voteMap(r, { p1: 'p2', p2: 'p4', p3: 'p2', p4: 'p5', p5: 'p4' });   // p2 : 2 voix, p4 : 2 voix, p5 : 1 -> égalité persistante
  eq(r.g.step, 'tiebreak'); eq(r.g.tied.sort().join(), 'p2,p4'); eq(E.act(r, 'p3', { target: 'p2' }), false, 'seul le Chef');
  eq(E.act(r, 'p1', { target: 'p5' }), false, 'doit choisir parmi les ex-æquo'); ok(E.act(r, 'p1', { target: 'p4' })); ok(dead(r, 'p4'));
});
t('le Chef mort désigne son successeur', () => {
  const r = mk(['villageois', 'loup', 'loup', 'villageois', 'villageois', 'villageois'], { chief: 'p1' });
  night(r, wolvesKill('p1')); eq(r.g.step, 'succ'); eq(E.act(r, 'p1', { target: 'p1' }), false); ok(E.act(r, 'p1', { target: 'p4' }));
  eq(r.chief, 'p4'); eq(r.g.step, 'talk');
});

/* ====================================================================== */
section('Défense & revote (règles du village)');
const V7 = (o = {}) => mk(['loup', 'villageois', 'villageois', 'villageois', 'villageois', 'villageois', 'villageois'], { chief: null, ...o });
// 1er vote : p3 seul en tête (4 voix) contre p2 (3 voix)
const SINGLE = { p1: 'p3', p2: 'p3', p4: 'p3', p5: 'p3', p3: 'p2', p6: 'p2', p7: 'p2' };
// 1er vote : p2 et p3 à égalité parfaite (3 – 3)
const TIE23 = { p1: 'p2', p4: 'p2', p5: 'p2', p6: 'p3', p7: 'p3', p2: 'p3', p3: 'p4' };
t('un seul plus voté : il se défend, puis REVOTE OUVERT à tout le monde', () => {
  const r = V7(); night(r); voteMap(r, SINGLE, { stopAtDefense: true });
  eq(r.g.step, 'defense'); eq(r.g.def.cur, 'p3'); eq(r.g.def.fresh.join(), 'p3'); eq(r.speaker, 'p3', 'seul l\'accusé a la parole');
  eq(E.priv(r, 'p3').act.kind, 'defense'); ok(E.priv(r, 'p3').act.self); eq(E.priv(r, 'p4').act, undefined, 'les autres n\'ont pas d\'action');
  eq(E.act(r, 'p4', { do: 'enddef' }), false, 'seul l\'accusé (ou le Chef) termine la défense');
  eq(E.act(r, 'p4', { target: 'p5' }), false, 'on ne vote pas pendant la défense');
  ok(E.act(r, 'p3', { do: 'enddef' })); eq(r.g.step, 'dayvote'); eq(r.g.rv, null, 'revote ouvert'); eq(r.g.vround, 1); eq(r.speaker, null);
  ok(E.act(r, 'p1', { target: 'p6' }), 'on peut voter n\'importe qui (même un autre que l\'accusé)');
});
t('le revote ouvert peut innocenter l\'accusé et en condamner un autre', () => {
  const r = V7(); night(r); voteMap(r, SINGLE, { stopAtDefense: true }); endDefenses(r);
  const m = { p1: 'p6', p2: 'p6', p3: 'p6', p4: 'p6', p5: 'p6', p6: 'p2', p7: 'p6' };
  for (const id of [...E.voters(r)]) ok(E.act(r, id, { target: m[id] }));
  // p6 est seul en tête et ne s'est pas encore défendu → il se défend à son tour
  eq(r.g.step, 'defense'); eq(r.g.def.cur, 'p6'); ok(!dead(r, 'p3'));
});
t('déjà défendu + seul en tête au revote : éliminé DIRECTEMENT, sans nouvelle défense', () => {
  const r = V7(); night(r); voteMap(r, SINGLE, { stopAtDefense: true }); endDefenses(r);
  const m = {}; E.voters(r).forEach(id => m[id] = id === 'p3' ? 'p2' : 'p3');
  for (const id of [...E.voters(r)]) ok(E.act(r, id, { target: m[id] }));
  ok(dead(r, 'p3')); ok(r.g.step !== 'defense', 'aucune défense'); ok(r.g.log.some(l => l.includes('déjà défendu')));
});
t('égalité de 2 : ils se défendent TOUS les deux (chacun son tour), puis revote ouvert', () => {
  const r = V7(); night(r); voteMap(r, TIE23, { stopAtDefense: true });
  eq(r.g.step, 'defense'); eq([...r.g.def.tied].sort().join(), 'p2,p3'); eq([...r.g.def.fresh].sort().join(), 'p2,p3');
  const first = r.g.def.cur, second = [...r.g.def.tied].find(x => x !== first);
  eq(E.act(r, second, { do: 'enddef' }), false, 'pas encore son tour'); ok(E.act(r, first, { do: 'enddef' }));
  eq(r.g.step, 'defense'); eq(r.g.def.cur, second); eq(r.speaker, second); ok(E.act(r, second, { do: 'enddef' }));
  eq(r.g.step, 'dayvote'); eq(r.g.rv, null, 'revote ouvert : on peut voter n\'importe qui'); ok(E.act(r, 'p1', { target: 'p7' }));
});
t('revote : un ex-défendeur de nouveau à égalité avec un NOUVEAU → seul le nouveau se défend', () => {
  const r = V7(); night(r); voteMap(r, TIE23, { stopAtDefense: true }); endDefenses(r);
  // p3 (déjà défendu) = 3 voix, p4 (nouveau) = 3 voix, p5 = 1
  const m = { p1: 'p3', p2: 'p3', p5: 'p3', p6: 'p4', p7: 'p4', p3: 'p4', p4: 'p5' };
  for (const id of [...E.voters(r)]) ok(E.act(r, id, { target: m[id] }));
  eq(r.g.step, 'defense'); eq(r.g.def.fresh.join(), 'p4', 'seul p4 se défend'); ok(r.g.def.tied.includes('p3'), 'p3 reste en lice');
  ok(E.act(r, 'p4', { do: 'enddef' })); eq(r.g.step, 'dayvote'); ok(!dead(r, 'p3') && !dead(r, 'p4'));
});
t('égalité persistante entre joueurs déjà défendus → personne ne meurt (ni Chef ni Bouc)', () => {
  const r = V7(); night(r); voteMap(r, TIE23, { stopAtDefense: true }); endDefenses(r);
  for (const id of [...E.voters(r)]) ok(E.act(r, id, { target: TIE23[id] === undefined || TIE23[id] === id ? 'p2' : TIE23[id] }));
  ok(r.g.step === 'night', 'égalité sans départage : on passe à la nuit'); eq(alive(r).length, 7);
});
t('égalité persistante : le Bouc Émissaire paie pour tous', () => {
  const r = mk(['bouc', 'loup', 'villageois', 'villageois', 'villageois', 'villageois', 'villageois'], { chief: null }); night(r);
  const m = { p1: 'p3', p4: 'p3', p5: 'p3', p6: 'p4', p7: 'p4', p2: 'p4', p3: 'p5' };     // p3 = 3 voix, p4 = 3 voix
  voteMap(r, m, { stopAtDefense: true }); eq([...r.g.def.tied].sort().join(), 'p3,p4'); endDefenses(r);
  for (const id of [...E.voters(r)]) ok(E.act(r, id, { target: m[id] }));       // même égalité au revote, tous déjà défendus
  ok(dead(r, 'p1'), 'le Bouc meurt'); eq(r.g.step, 'bouc');
});
t('égalité persistante : le Chef tranche entre les ex-æquo', () => {
  const r = V7({ chief: 'p1' }); night(r);
  const m = { p1: 'p2', p4: 'p2', p5: 'p2', p2: 'p3', p6: 'p3', p7: 'p3', p3: 'p4' };       // p2 = 3 voix (dont le Chef : 1) ; p3 = 3 voix
  voteMap(r, m, { stopAtDefense: true }); eq(r.g.step, 'defense'); endDefenses(r);
  for (const id of [...E.voters(r)]) ok(E.act(r, id, { target: m[id] }));
  eq(r.g.step, 'tiebreak'); eq([...r.g.tied].sort().join(), 'p2,p3'); ok(E.act(r, 'p1', { target: 'p2' })); ok(dead(r, 'p2'));
});
t('le Chef peut passer une défense trop longue', () => {
  const r = V7({ chief: 'p1' }); night(r); voteMap(r, SINGLE, { stopAtDefense: true });
  eq(r.g.step, 'defense'); ok(E.priv(r, 'p1').act, 'le Chef a un bouton pour passer'); ok(E.act(r, 'p1', { do: 'enddef' })); eq(r.g.step, 'dayvote');
});
t('la mémoire des défenses est remise à zéro chaque nouvelle journée', () => {
  const r = V7(); night(r); voteMap(r, SINGLE, { stopAtDefense: true }); endDefenses(r);
  ok(r.g.defended.p3); const m = {}; E.voters(r).forEach(id => m[id] = id === 'p2' ? 'p4' : 'p2'); for (const id of [...E.voters(r)]) ok(E.act(r, id, { target: m[id] }));
  endDefenses(r); finishVote(r, m); night(r); eq(Object.keys(r.g.defended).length, 0); eq(r.g.vround, 0);
});
t('vote verrouillé (option CFG.lockVote) : seuls les ex-æquo peuvent être votés au revote', () => {
  E.CFG.lockVote = true;
  try {
    const r = V7(); night(r); voteMap(r, TIE23, { stopAtDefense: true }); endDefenses(r);
    eq(r.g.step, 'dayvote'); eq([...r.g.rv].sort().join(), 'p2,p3'); eq(E.act(r, 'p1', { target: 'p7' }), false, 'hors verrou refusé'); ok(E.act(r, 'p1', { target: 'p2' }));
    eq(E.priv(r, 'p1').act.rv.length, 2);
  } finally { E.CFG.lockVote = false; }
});
t('par défaut le revote n\'est PAS verrouillé (on peut voter n\'importe qui)', () => { eq(E.CFG.lockVote, false); });
t('l\'accusé en pleine défense qui fuit : la partie continue', () => {
  const r = V7(); night(r); voteMap(r, SINGLE, { stopAtDefense: true }); E.playerLeft(r, 'p3');
  ok(dead(r, 'p3')); ok(r.g.step !== 'defense' || r.g.def.cur !== 'p3', 'pas de blocage');
});

section('Départs de joueurs & confidentialité');
t('un loup qui fuit en pleine nuit ne bloque pas la partie', () => {
  const r = mk(['loup', 'loup', 'villageois', 'villageois', 'villageois']);
  E.act(r, 'p1', { target: 'p3' }); E.playerLeft(r, 'p2'); ok(dead(r, 'p2')); eq(r.g.step, 'talk'); ok(dead(r, 'p3'));
});
t('le Chasseur qui fuit pendant son tir ne bloque pas', () => {
  const r = mk(['loup', 'loup', 'chasseur', 'villageois', 'villageois', 'villageois']);
  night(r, wolvesKill('p3')); eq(r.g.step, 'hunter'); E.playerLeft(r, 'p3'); eq(r.g.step, 'talk');
});
t('le Chef qui fuit : un nouveau Chef est nommé', () => {
  const r = mk(['villageois', 'loup', 'villageois', 'villageois', 'villageois'], { chief: 'p1' });
  night(r); E.playerLeft(r, 'p1'); ok(r.chief && r.chief !== 'p1' && r.g.alive[r.chief]);
});
t('la dernière victime fuit → fin de partie', () => {
  const r = mk(['loup', 'villageois', 'villageois']); night(r); E.playerLeft(r, 'p1'); eq(r.g.winner, 'village');
});
t('priv() : aucune fuite de rôles adverses', () => {
  const r = mk(['loup', 'loup', 'sorciere', 'voyante', 'villageois', 'villageois']);
  const p = JSON.stringify(E.priv(r, 'p5')); ['loup', 'sorciere', 'voyante'].forEach(x => ok(!p.includes(x), 'fuite : ' + x));
  const g = E.pub(r).g; eq(g.roles, undefined);
});

/* ====================================================================== */
/* FUZZ : des centaines de parties complètes jouées par des bots           */
/* ====================================================================== */
section('Scénarios multi-nuits (Chasseur, Sorcière, Salvateur, Égalités, Ancien, parité)');
t('scénario A : Salvateur sauve la cible n1, ne peut pas rejouer la même protection n2, Sorcière sauve n2, mort n3', () => {
  const r = mk(['loup', 'salvateur', 'sorciere', 'villageois', 'villageois', 'villageois', 'villageois']);
  night(r, { ...wolvesKill('p4'), salvateur: () => [{ target: 'p4' }] }); eq(alive(r).length, 7, 'n1 : personne ne meurt'); eq(r.g.step, 'talk');
  voteNobody(r);
  eq(r.g.night, 2);
  night(r, { ...wolvesKill('p4'), salvateur: (rr, id) => { eq(E.act(rr, id, { target: 'p4' }), false, 'pas 2 nuits de suite la même personne'); return [{ target: 'p5' }]; }, sorciere: () => [{ do: 'heal' }, { do: 'done' }] });
  ok(!dead(r, 'p4'), 'n2 : p4 est sauvé par la Sorcière (protection ailleurs)'); voteNobody(r);
  eq(r.g.night, 3); night(r, { ...wolvesKill('p4'), salvateur: () => [{ target: 'p6' }], sorciere: () => [{ do: 'done' }] });
  ok(dead(r, 'p4'), 'n3 : plus de potion de vie, p4 meurt'); eq(r.g.winner, null);
});
t('scénario B : Sorcière sauve n1 puis empoisonne un loup n2 ; loups + poison = 2 morts ; le village gagne', () => {
  const r = mk(['loup', 'villageois', 'sorciere', 'villageois', 'villageois', 'villageois']);
  night(r, { ...wolvesKill('p2'), sorciere: () => [{ do: 'heal' }, { do: 'done' }] }); ok(!dead(r, 'p2')); voteNobody(r);
  night(r, { ...wolvesKill('p2'), sorciere: () => [{ do: 'poison', target: 'p1' }, { do: 'done' }] });
  ok(dead(r, 'p1') && dead(r, 'p2'), 'le loup empoisonné et la victime des loups meurent'); eq(r.g.winner, 'village');
});
t('scénario C : Chasseur tué la nuit 3 par les loups tire sur le dernier loup -> victoire du village', () => {
  const r = mk(['loup', 'loup', 'chasseur', 'villageois', 'villageois', 'villageois', 'villageois', 'villageois']);
  night(r); voteAll(r, 'p1'); ok(dead(r, 'p1')); eq(r.g.night, 2, 'on entre dans la nuit 2 après le mort du vote');
  eq(r.g.winner, null); night(r, wolvesKill('p4')); ok(dead(r, 'p4')); voteNobody(r);
  eq(r.g.night, 3); night(r, wolvesKill('p3')); eq(r.g.step, 'hunter', 'le Chasseur doit tirer');
  ok(E.act(r, 'p3', { target: 'p2' }), 'il tire sur le dernier loup'); ok(dead(r, 'p2')); eq(r.g.winner, 'village');
});
t('scénario D : Chasseur éliminé par le vote le jour 1 tire, puis la nuit 2 se joue normalement', () => {
  const r = mk(['loup', 'loup', 'chasseur', 'villageois', 'villageois', 'villageois', 'villageois', 'villageois']);
  night(r); voteAll(r, 'p3'); eq(r.g.step, 'hunter'); ok(E.act(r, 'p3', { target: 'p4' })); ok(dead(r, 'p3') && dead(r, 'p4'));
  eq(r.g.step, 'night', 'après le tir, la nuit 2 commence'); eq(r.g.night, 2); eq(r.g.sub, 'loups'); night(r, wolvesKill('p5')); ok(dead(r, 'p5')); eq(r.g.step, 'talk');
});
t('scénario E : égalité jour 1 sans mort, la nuit 2 et le jour 2 fonctionnent encore', () => {
  const r = mk(['loup', 'villageois', 'villageois', 'villageois', 'villageois', 'villageois'], { chief: null });
  night(r); voteNobody(r); eq(alive(r).length, 6, 'personne ne meurt (égalité parfaite, pas de Chef)'); eq(r.g.night, 2);
  night(r, wolvesKill('p2')); voteAll(r, 'p3'); ok(dead(r, 'p2') && dead(r, 'p3')); eq(r.g.night, 3); eq(r.g.winner, null);
});
t('scénario F : l\'Ancien éliminé au vote n1 -> nuit 2 : plus de Voyante ni de Sorcière, les loups jouent seuls', () => {
  const r = mk(['ancien', 'loup', 'voyante', 'sorciere', 'villageois', 'villageois', 'villageois']);
  night(r); voteAll(r, 'p1'); ok(dead(r, 'p1')); ok(r.g.powersLost); eq(r.g.step, 'night'); eq(r.g.sub, 'loups', 'seuls les loups se réveillent'); eq(E.pub(r).g.awake, 'loups');
  night(r, wolvesKill('p5')); ok(dead(r, 'p5')); eq(r.g.step, 'talk'); voteNobody(r); eq(r.g.night, 3); eq(r.g.sub, 'loups');
});
t('scénario G : 3 nuits jusqu\'à 1 loup + 1 survivant -> les loups gagnent au lever du jour', () => {
  const r = mk(['loup', 'villageois', 'villageois', 'villageois']);
  night(r, wolvesKill('p2')); voteNobody(r); eq(r.g.winner, null); eq(alive(r).length, 3, '1 loup contre 2 : on continue');
  night(r, wolvesKill('p3')); eq(alive(r).length, 2); eq(r.g.winner, 'loups', '1 loup + 1 villageois : les loups gagnent');
});
t('scénario H : mode rythmé (serveur) : la nuit reste ouverte jusqu\'à dawn(), aucune action possible entre-temps, 3 nuits de suite', () => {
  const r = mk(['loup', 'voyante', 'villageois', 'villageois', 'villageois', 'villageois', 'villageois']); r.pace = true;
  for (let n = 1; n <= 3; n++) {
    night(r, wolvesKill(alive(r).filter(i => i !== 'p1' && i !== 'p2')[0]));
    eq(r.g.step, 'night', 'n' + n + ' : la nuit attend'); ok(r.g.dawnWait, 'dawnWait'); eq(E.pub(r).g.awake, null);
    eq(E.act(r, 'p1', { target: 'p2' }), false, 'aucune action pendant l\'attente'); ok(E.dawn(r)); eq(E.dawn(r), false, 'dawn() ne s\'exécute qu\'une fois'); eq(r.g.step, 'talk');
    if (n < 3) { voteNobody(r); eq(r.g.night, n + 1); }
  }
});

section('Fuzz : parties complètes aléatoires, tous les rôles');
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let x = Math.imul(a ^ a >>> 15, 1 | a); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296; }; }
const pk = (rand, a) => a[Math.floor(rand() * a.length)];
function randRoles(rand) {
  const size = 5 + Math.floor(rand() * 12), roles = { loup: 1 + Math.floor(size / 5) };
  const total = () => Object.values(roles).reduce((a, b) => a + b, 0), need = () => size + (roles.voleur ? 2 : 0);
  let guard = 0;
  while (total() < need() && guard++ < 500) {
    const d = pk(rand, ROLES), cur = roles[d.id] || 0;
    if (cur >= (d.max || 99)) { if (rand() < .3) roles.villageois = (roles.villageois || 0) + 1; continue; }
    roles[d.id] = cur + 1;
  }
  while (total() < need()) roles.villageois = (roles.villageois || 0) + 1;
  while (total() > need()) { const k = Object.keys(roles).find(x => x !== 'loup' && x !== 'voleur'); if (--roles[k] === 0) delete roles[k]; }
  if (!Object.keys(roles).some(x => !E.WOLFR.has(x))) { roles.villageois = 1; const k = Object.keys(roles).find(x => x !== 'villageois' && x !== 'voleur'); if (--roles[k] === 0) delete roles[k]; }
  return { size, roles };
}
function botMove(r, id, P, rand) {
  const a = P.act, al = alive(r), oth = al.filter(i => i !== id);
  switch (a.kind) {
    case 'voleur': return (a.forced || rand() < .5) ? { do: 'take', idx: rand() < .5 ? 0 : 1 } : { do: 'keep' };
    case 'cupidon': { const x = pk(rand, al); return { a: x, b: pk(rand, al.filter(i => i !== x)) }; }
    case 'fratrie': return { do: 'ok' };
    case 'enfant': return { target: pk(rand, oth) };
    case 'comedien': return a.cards.length && rand() < .7 ? { do: 'pick', card: pk(rand, a.cards) } : { do: 'pass' };
    case 'salvateur': return { target: pk(rand, al.filter(i => i !== a.last)) };
    case 'voyante': case 'renard': return { target: pk(rand, oth) };
    case 'corbeau': return rand() < .3 ? { target: 'none' } : { target: pk(rand, oth) };
    case 'loups': return rand() < .05 ? { target: 'none' } : { target: pk(rand, al.filter(i => !E.isWolf(r, i))) };
    case 'convert': return rand() < .6 ? { do: 'convert' } : { do: 'pass' };
    case 'loupblanc': return rand() < .5 ? { do: 'pass' } : { target: pk(rand, al.filter(i => i !== id && E.isWolf(r, i))) };
    case 'sorciere':
      if (a.heal && a.victim && rand() < .5) return { do: 'heal' };
      if (a.poison && rand() < .3) return { do: 'poison', target: pk(rand, oth) };
      return { do: 'done' };
    case 'flute': { const c = [...a.cands], x = pk(rand, c); return { a: x, b: c.length > 1 ? pk(rand, c.filter(i => i !== x)) : undefined }; }
    case 'hunter': return { target: pk(rand, al) };
    case 'succ': return { target: pk(rand, al.filter(i => i !== id)) };
    case 'bouc': return { ids: al.filter(() => rand() < .7) };
    case 'servante': return { do: rand() < .5 ? 'take' : 'no' };
    case 'tiebreak': return { target: pk(rand, a.tied) };
    case 'dayvote': return { target: pk(rand, a.rv ? oth.filter(i => a.rv.includes(i)) : oth) };
    case 'defense': return { do: 'enddef' };
    case 'mute': return rand() < .4 ? { do: 'pass' } : { target: pk(rand, a.cands) };
  }
  throw new Error('type d\'action inconnu : ' + a.kind);
}
const COV = { kinds: {}, winners: {}, roles: new Set(), extra: {} };
const NARR_COV = { lines: 0, kinds: {} }; function narrate(r, nv) { const cur = structuredClone(E.pub(r)), items = N.script(nv.prev, cur, ROLES); for (const it of items) { NARR_COV.lines++; NARR_COV.kinds[it.kind] = (NARR_COV.kinds[it.kind] || 0) + 1; if (!(it.text && it.text.length >= 8) || /undefined|null|NaN|\[object|\$\{/.test(it.text)) throw new Error(`phrase du narrateur invalide : ${JSON.stringify(it.text)}`); } nv.prev = cur; } function playOne(seed, withLeaves, narr) {
  const rand = rng(seed), { size, roles } = randRoles(rand);
  const players = new Map(); for (let i = 1; i <= size; i++) players.set('p' + i, { id: 'p' + i, name: 'P' + i });
  const r = { code: 'FZ' + seed, size, host: 'p1', phase: 'roles', players, roles, votes: {}, cands: [], chief: 'p' + (1 + Math.floor(rand() * size)), speaker: null, g: null, rig: { rand } };
  const err = E.validateLock(r); if (err) throw new Error('composition invalide générée : ' + err + ' ' + JSON.stringify(roles));
  const nv = narr ? { prev: structuredClone(E.pub(r)) } : null; E.startGame(r); const g = r.g; Object.values(g.roles).forEach(x => COV.roles.add(x));
  for (let it = 0; it < 6000; it++) { if (nv) narrate(r, nv);
    if (g.step === 'end') break;
    if (withLeaves && rand() < .012) { const cand = [...players.values()].filter(p => !p.left); if (cand.length > 2) E.playerLeft(r, pk(rand, cand).id); if (g.step === 'end') break; }
    if (g.step === 'talk') {
      const ch = r.chief; ok(ch && g.alive[ch], 'Chef mort ou absent au débat (' + ch + ')');
      const j = [...players.keys()].find(i => g.alive[i] && g.roles[i] === 'juge' && E.priv(r, i).canSecond);
      if (j && rand() < .4) { ok(E.act(r, j, { do: 'second' })); COV.extra.second = (COV.extra.second || 0) + 1; }
      ok(E.toVote(r)); continue;
    }
    // Petite Fille : espionne parfois
    const spy = [...players.keys()].find(i => !players.get(i).left && E.priv(r, i) && E.priv(r, i).canSpy);
    if (spy && rand() < .5) { if (E.act(r, spy, { do: 'spy' })) COV.extra.spy = (COV.extra.spy || 0) + 1; }
    const cands = [...players.keys()].filter(i => !players.get(i).left).map(i => [i, E.priv(r, i)]).filter(([, P]) => P && P.act && !P.act.done);
    if (!cands.length) throw new Error(`BLOQUÉ (graine ${seed}) : étape=${g.step} sub=${g.sub} actor=${g.actor} — personne ne peut agir`);
    let done = false;
    for (const [i, P] of cands.sort(() => rand() - .5)) {
      for (let k = 0; k < 4 && !done; k++) {
        const m = botMove(r, i, P, rand);
        if (E.act(r, i, m)) { done = true; COV.kinds[P.act.kind] = (COV.kinds[P.act.kind] || 0) + 1; }
      }
      if (done) break;
    }
    if (!done) throw new Error(`BLOQUÉ (graine ${seed}) : toutes les actions refusées à l'étape ${g.step}/${g.sub} par ${cands.map(c => c[0] + ':' + c[1].act.kind).join(',')}`);
    // invariants
    if (g.lovers && g.alive[g.lovers[0]] !== g.alive[g.lovers[1]]) throw new Error(`amoureux désynchronisés (graine ${seed})`);
    for (const [i, v] of Object.entries(g.alive)) if (!v && !g.rev[i]) throw new Error(`mort sans rôle révélé (graine ${seed}) ${i}`);
  }
  if (g.step !== 'end') throw new Error(`partie non terminée après 6000 actions (graine ${seed}) étape=${g.step}/${g.sub}`);
  ok(['village', 'loups', 'amoureux', 'loup-blanc', 'flutiste', 'ange', 'nul'].includes(g.winner), 'vainqueur inconnu : ' + g.winner);
  COV.winners[g.winner] = (COV.winners[g.winner] || 0) + 1;
  return g.night;
}
t('600 parties complètes sans blocage ni exception', () => { for (let s = 1; s <= 600; s++) playOne(s, false); });
t('300 parties avec départs aléatoires de joueurs', () => { for (let s = 1001; s <= 1300; s++) playOne(s, true); });
t(`Narrateur : 250 parties aléatoires racontées sans exception ni phrase cassée`, () => { for (let s = 2001; s <= 2250; s++) playOne(s, s % 2 === 0, true); ok(NARR_COV.lines > 1000, `trop peu de phrases : ${NARR_COV.lines}`); for (const k of `night wake sleep dawn death end vote`.split(` `)) ok(NARR_COV.kinds[k] > 0, `jamais dit : ${k}`); });
t('couverture : tous les rôles ont été distribués', () => { const miss = ROLES.filter(r => !COV.roles.has(r.id)).map(r => r.id); eq(miss.join(), '', 'rôles jamais joués : ' + miss); });
t('couverture : toutes les actions ont été exécutées', () => {
  const need = ['voleur', 'cupidon', 'fratrie', 'enfant', 'comedien', 'salvateur', 'voyante', 'loups', 'convert', 'loupblanc', 'sorciere', 'corbeau', 'renard', 'flute', 'hunter', 'succ', 'bouc', 'servante', 'tiebreak', 'defense', 'mute', 'dayvote'];
  const miss = need.filter(k => !COV.kinds[k]); eq(miss.join(), '', 'actions jamais jouées : ' + miss);
});
console.log('\n   actions jouées :', JSON.stringify(COV.kinds), '\n   + ', JSON.stringify(COV.extra), '\n   victoires :', JSON.stringify(COV.winners));

console.log(`\n${fail ? '✗' : '✓'} ${pass} réussis, ${fail} échoués`);
if (fail) { console.log('Échecs :\n - ' + failures.join('\n - ')); process.exit(1); }
