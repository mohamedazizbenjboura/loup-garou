// Simulation headless : 7 bots jouent une partie complète pour tester le moteur
const WebSocket = require('ws');
process.env.PACE_SCALE = process.env.PACE_SCALE || '0.05';   // simulation accélée : pauses de narration réduites
const server = require('./server.js');
server.listen(3999, () => run());
const N = 7, bots = [];
const ROLEPLAN = [['loup', 2], ['voyante', 1], ['sorciere', 1], ['chasseur', 1], ['cupidon', 1], ['villageois', 1]];
let code = null, events = [], lastLog = '';
function mk(i) {
  return new Promise(res => {
    const ws = new WebSocket('ws://localhost:3999'), b = { i, ws, id: null, S: null, P: null };
    ws.on('open', () => { ws.send(JSON.stringify(i === 0 ? { t: 'create', name: 'B0', size: N } : { t: 'join', name: 'B' + i, code })); res(b); });
    ws.on('message', raw => { const m = JSON.parse(raw); if (m.t === 'hello') b.id = m.id; if (m.t === 'state') { b.S = m.s; b.P = m.p; react(b); } if (m.t === 'err') console.log('ERR', m.m); });
    bots.push(b);
  });
}
const tx = (b, o) => b.ws.send(JSON.stringify(o));
const pick = arr => arr[Math.random() * arr.length | 0];
let stage = 0, acted = new Set();
function react(b) {
  const S = b.S, P = b.P;
  if (S.phase === 'roles' && b.i === 0 && stage === 0) { stage = 1; ROLEPLAN.forEach(([id, n]) => { for (let k = 0; k < n; k++) tx(b, { t: 'role', id, d: 1 }); }); setTimeout(() => tx(b, { t: 'lock' }), 200); }
  if (S.phase === 'vote' && !S.voted.includes(b.id)) tx(b, { t: 'vote', target: bots[0].id });
  if (S.phase === 'play' && b.i === 0 && stage === 1) { stage = 2; setTimeout(() => tx(b, { t: 'start' }), 100); }
  if (S.phase === 'game') {
    const g = S.g; if (g.log.join() !== lastLog) { lastLog = g.log.join(); console.log('[LOG]', g.step, g.log.join(' | ')); }
    if (g.step === 'end') { if (!acted.has('end')) { acted.add('end'); console.log('FIN :', g.winner, 'nuits', g.night); finish(0); } return; }
    if (g.step === 'talk' && b.id === S.chief) setTimeout(() => tx(b, { t: 'tovote' }), 50);
    if (P && P.act) {
      const a = P.act, alive = S.players.filter(p => g.alive[p.id]).map(p => p.id), key = b.id + a.kind + g.night + g.step + JSON.stringify(a) + g.log.join('|');
      if (a.kind === 'defense' && !a.self) return;
      if (acted.has(key)) return; acted.add(key);
      const others = alive.filter(i => i !== b.id);
      setTimeout(() => {
        if (a.kind === 'cupidon') tx(b, { t: 'act', a: others[0], b: others[1] });
        else if (a.kind === 'salvateur') tx(b, { t: 'act', target: pick(alive.filter(i => i !== a.last)) });
        else if (a.kind === 'voyante') tx(b, { t: 'act', target: pick(others) });
        else if (a.kind === 'loups') tx(b, { t: 'act', target: pick(alive.filter(i => !P.wolves.includes(i))) });
        else if (a.kind === 'sorciere') tx(b, { t: 'act', do: a.victim && a.heal && Math.random() < .5 ? 'heal' : 'done' });
        else if (a.kind === 'hunter') tx(b, { t: 'act', target: pick(alive) });
        else if (a.kind === 'dayvote') tx(b, { t: 'act', target: pick(a.rv ? others.filter(i => a.rv.includes(i)) : others) });
        else if (a.kind === 'defense') { if (a.self) tx(b, { t: 'act', do: 'enddef' }); }
        else if (a.kind === 'succ') tx(b, { t: 'act', target: pick(others) });
        else if (a.kind === 'tiebreak') tx(b, { t: 'act', target: pick(a.tied) });
        else if (a.kind === 'servante') tx(b, { t: 'act', do: 'no' });
        else if (a.kind === 'bouc') tx(b, { t: 'act', ids: alive });
      }, 20);
    }
  }
}
function finish(c) { setTimeout(() => { bots.forEach(b => b.ws.close()); server.close(); process.exit(c); }, 300); }
async function run() {
  const b0 = await mk(0);
  await new Promise(r => { const iv = setInterval(() => { if (b0.S) { code = b0.S.code; clearInterval(iv); r(); } }, 20); });
  for (let i = 1; i < N; i++) await mk(i);
  setTimeout(() => { console.log('TIMEOUT / BLOQUÉ à', bots[0].S && bots[0].S.phase, bots[0].S && bots[0].S.g && bots[0].S.g.step, JSON.stringify(bots.map(x => x.P && x.P.act && x.P.act.kind))); finish(1); }, 15000);
}

