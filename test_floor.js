'use strict';
/* TEST DU DÉBAT TOUR À TOUR : le Chef donne la parole, le joueur parle seul puis passe, le Chef choisit le suivant. */
const E = require('./engine.js');
E.CFG.firstDayTurns = 0;   // ici on teste le débat illimité (la limite du 1er jour est testée dans test_engine.js)
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('   ✗ ' + m); } };

const ids = ['p1', 'p2', 'p3', 'p4', 'p5'];
const r = { code: 'TEST', size: 5, host: 'p1', phase: 'play', players: new Map(), roles: { loup: 1, villageois: 3, voyante: 1 }, votes: {}, cands: [], chief: 'p1', speaker: null, round: 0, tally: null, g: null, chat: [], chatN: 0 };
ids.forEach(i => r.players.set(i, { id: i, name: i }));
E.startGame(r);
const g = r.g; g.step = 'talk'; g.spoke = {}; r.speaker = null;     // on se place directement au débat du jour

ok(E.waiting(r).length === 5, 'au départ, 5 joueurs n\'ont pas parlé');
ok(!E.giveFloor(r, 'p2', 'p3'), 'un non-Chef ne peut pas donner la parole');
ok(E.giveFloor(r, 'p1', 'p2') && r.speaker === 'p2', 'le Chef donne la parole à p2');
ok(!E.giveFloor(r, 'p1', 'p3') && r.speaker === 'p2', 'le Chef ne peut pas donner la parole pendant que p2 parle (il parle seul)');
ok(!E.passFloor(r, 'p3') && r.speaker === 'p2', 'un autre joueur ne peut pas passer la parole de p2');
ok(E.passFloor(r, 'p2') && r.speaker === null, 'p2 dit « passe » : plus personne ne parle');
ok(E.pub(r).spoke.includes('p2'), 'pub() indique que p2 a parlé');
ok(!E.waiting(r).includes('p2') && E.waiting(r).length === 4, 'p2 n\'est plus dans la liste d\'attente');
ok(!E.giveFloor(r, 'p1', 'p2'), 'p2 ne peut pas reparler le même jour (tour de rôle)');
ok(!E.passFloor(r, 'p1'), 'rien à passer quand personne ne parle');
ok(E.giveFloor(r, 'p1', 'p3') && r.speaker === 'p3', 'le Chef choisit le suivant : p3');
ok(E.passFloor(r, 'p1') && r.speaker === null && E.pub(r).spoke.includes('p3'), 'le Chef peut couper la parole (p3 compté comme passé)');
g.muted = 'p4';
ok(!E.giveFloor(r, 'p1', 'p4'), 'un joueur muet (Loup Noir) ne reçoit pas la parole');
ok(!E.waiting(r).includes('p4'), 'un joueur muet n\'est pas attendu');
g.muted = null;
g.alive.p5 = false;
ok(!E.giveFloor(r, 'p1', 'p5'), 'un mort ne reçoit pas la parole');
ok(E.giveFloor(r, 'p1', 'p4') && E.passFloor(r, 'p4'), 'p4 parle puis passe');
ok(E.waiting(r).length === 1 && E.waiting(r)[0] === 'p1', 'il ne reste que le Chef lui-même');
ok(E.giveFloor(r, 'p1', 'p1') && E.passFloor(r, 'p1'), 'le Chef peut aussi se donner la parole puis passer');
ok(E.waiting(r).length === 0, 'tout le monde a parlé');
ok(E.toVote(r) && g.step === 'dayvote' && r.speaker === null, 'le Chef lance le vote');
ok(!E.giveFloor(r, 'p1', 'p2'), 'plus de tour de parole pendant le vote');

console.log(fail ? '\n✗ ' + fail + ' échec(s)' : '\n✓ ' + pass + ' vérifications OK');
process.exit(fail ? 1 : 0);
