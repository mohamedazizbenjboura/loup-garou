'use strict';
/* Test LIVE de bout en bout : un vrai Chrome (clics réels sur l'interface) + 3 bots, parties à 4 joueurs
   sur le site déployé. Couvre les 28 rôles via plusieurs compositions.
   Usage : node test_live.js            (toutes les compositions, REPS=2 parties chacune)
           ONLY=1,4 REPS=3 node test_live.js
           SITE=http://localhost:3000 WSURL=ws://localhost:3000 node test_live.js   (en local)            */
const WebSocket = require('ws'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { spawn } = require('child_process');
const SITE = (process.env.SITE || 'https://loup-vert.vercel.app').replace(/\/$/, '');
const WSURL = process.env.WSURL || 'wss://loup-garou-server-9stk.onrender.com';
const REPS = +(process.env.REPS || 2), ONLY = process.env.ONLY ? process.env.ONLY.split(',').map(Number) : null;
const CDP = +(process.env.CDP || 9444);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => fs.existsSync(p));
const OUT = path.join(__dirname, 'screenshots'); fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pk = a => a[Math.floor(Math.random() * a.length)];

const SC = [
  { n: 1, name: 'classique : voyante, sorcière, chasseur', roles: { loup: 1, voyante: 1, sorciere: 1, chasseur: 1 }, chief: 'bot' },
  { n: 2, name: 'loup noir, cupidon, salvateur, petite fille', roles: { 'loup-noir': 1, cupidon: 1, salvateur: 1, 'petite-fille': 1 }, chief: 'me' },
  { n: 3, name: 'loup ancien, ancien, idiot, bouc', roles: { 'loup-ancien': 1, ancien: 1, idiot: 1, bouc: 1 }, chief: 'bot' },
  { n: 4, name: 'infect, voleur, corbeau, renard (+2 cartes)', roles: { infect: 1, voleur: 1, corbeau: 1, renard: 1, villageois: 2 }, chief: 'me' },
  { n: 5, name: 'loup blanc, loup, montreur, servante', roles: { 'loup-blanc': 1, loup: 1, montreur: 1, servante: 1 }, chief: 'bot' },
  { n: 6, name: 'loup, 2 sœurs, enfant sauvage', roles: { loup: 1, soeur: 2, enfant: 1 }, chief: 'me' },
  { n: 7, name: 'loup, 3 frères', roles: { loup: 1, frere: 3 }, chief: 'bot' },
  { n: 8, name: 'loup, comédien, juge bègue, chevalier', roles: { loup: 1, comedien: 1, juge: 1, chevalier: 1 }, chief: 'me' },
  { n: 9, name: 'loup, joueur de flûte, ange, villageois', roles: { loup: 1, flutiste: 1, ange: 1, villageois: 1 }, chief: 'bot' },
  { n: 10, name: 'loup noir, infect, sorcière, voyante', roles: { 'loup-noir': 1, infect: 1, sorciere: 1, voyante: 1 }, chief: 'me' },
  { n: 11, name: 'BUG UTILISATEUR : loup, voyante, sorcière, villageois', roles: { loup: 1, voyante: 1, sorciere: 1, villageois: 1 }, chief: 'me' },
];

const results = [], allIssues = [], rolesUI = new Set(), kindsUI = new Set(), rolesSeen = new Set(), kindsAll = new Set();
const getJSON = url => new Promise((res, rej) => http.get(url, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej));
async function until(fn, ms, label) { const t0 = Date.now(); for (;;) { let v; try { v = await fn(); } catch (e) { v = null; } if (v) return v; if (Date.now() - t0 > ms) throw new Error('délai dépassé : ' + label); await sleep(120); } }

async function openCDP() {
  const tg = await until(async () => { const l = await getJSON(`http://127.0.0.1:${CDP}/json/list`); return l.find(t => t.type === 'page'); }, 20000, 'Chrome');
  const ws = new WebSocket(tg.webSocketDebuggerUrl, { perMessageDeflate: false }); await new Promise(r => ws.on('open', r));
  let id = 0; const pend = new Map(), errors = [];
  ws.on('message', raw => {
    const m = JSON.parse(raw);
    if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push('exception: ' + ((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text));
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('console.error: ' + m.params.args.map(a => a.value || a.description).join(' '));
  });
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error('eval : ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text)); return r.result.value; };
  const shot = async name => { try { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.data, 'base64')); } catch (e) {} };
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  return { send, ev, shot, errors, ws };
}

/* ---------- Bots ---------- */
function mkBot(i, code, note) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(WSURL), b = { i, name: 'Bot' + i, ws, id: null, S: null, P: null, sent: new Map() };
    const to = setTimeout(() => rej(new Error('bot ' + i + ' : pas de réponse du serveur')), 90000);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'join', name: b.name, code })));
    ws.on('message', raw => {
      const m = JSON.parse(raw);
      if (m.t === 'hello') { b.id = m.id; clearTimeout(to); res(b); }
      else if (m.t === 'state') { b.S = m.s; b.P = m.p; }
      else if (m.t === 'err') note('server-err', b.name + ' : ' + m.m);
    });
    ws.on('error', e => note('bot-ws', b.name + ' : ' + e.message));
  });
}
const tx = (b, o) => { try { b.ws.send(JSON.stringify(o)); } catch (e) {} };

function botMove(S, P, id) {
  const g = S.g, a = P.act, al = S.players.map(p => p.id).filter(i => g.alive[i]), oth = al.filter(i => i !== id), wolves = P.wolves || [];
  switch (a.kind) {
    case 'voleur': return (a.forced || Math.random() < .5) ? { do: 'take', idx: Math.random() < .5 ? 0 : 1 } : { do: 'keep' };
    case 'cupidon': { const x = pk(al); return { a: x, b: pk(al.filter(i => i !== x)) }; }
    case 'fratrie': return a.done ? null : { do: 'ok' };
    case 'enfant': return { target: pk(oth) };
    case 'comedien': return a.cards && a.cards.length && Math.random() < .7 ? { do: 'pick', card: pk(a.cards) } : { do: 'pass' };
    case 'salvateur': return { target: pk(al.filter(i => i !== a.last)) };
    case 'voyante': case 'renard': return { target: pk(oth) };
    case 'corbeau': return Math.random() < .3 ? { target: 'none' } : { target: pk(oth) };
    case 'loups': return a.voted ? null : { target: pk(al.filter(i => !wolves.includes(i))) };
    case 'convert': return a.done ? null : (Math.random() < .6 ? { do: 'convert' } : { do: 'pass' });
    case 'loupblanc': return Math.random() < .5 ? { do: 'pass' } : { target: pk(al.filter(i => i !== id && wolves.includes(i))) };
    case 'sorciere':
      if (a.heal && a.victim && Math.random() < .5) return { do: 'heal' };
      if (a.poison && Math.random() < .3) return { do: 'poison', target: pk(oth) };
      return { do: 'done' };
    case 'flute': { const c = [...a.cands], x = pk(c); return { a: x, b: c.length > 1 ? pk(c.filter(i => i !== x)) : undefined }; }
    case 'hunter': return { target: pk(al) };
    case 'succ': return { target: pk(oth) };
    case 'bouc': return { ids: al };
    case 'servante': return { do: Math.random() < .5 ? 'take' : 'no' };
    case 'tiebreak': return { target: pk(a.tied) };
    case 'dayvote': return a.voted ? null : { target: pk(a.rv ? oth.filter(i => a.rv.includes(i)) : oth) };
    case 'defense': return a.self ? { do: 'enddef' } : null;
    case 'mute': return Math.random() < .4 ? { do: 'pass' } : { target: pk(a.cands) };
    case 'jugesecond': return null;
  }
  return null;
}

/* ---------- Navigateur : clics RÉELS sur l'interface ---------- */
function makeUI(B, note) {
  const rectInfo = sel => B.ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)}); if(!el) return {missing:true}; el.scrollIntoView({block:'center'}); const r=el.getBoundingClientRect(); const x=r.left+r.width/2, y=r.top+r.height/2; const top=document.elementFromPoint(x,y); return {x,y,disabled:!!el.disabled,hit:!!top&&(el===top||el.contains(top)),top:top?(top.tagName+'.'+top.className+'#'+top.id):'(rien)'}})()`);
  async function click(sel, what) {
    let last = null;
    for (let i = 0; i < 25; i++) {
      const r = await rectInfo(sel); last = r;
      if (r.missing) { await sleep(150); continue; }
      if (r.disabled) { await sleep(150); if (i < 24) continue; note('click', (what || sel) + ' : bouton désactivé'); return false; }
      if (!r.hit) { await sleep(200); if (i < 24) continue; note('click-bloqué', (what || sel) + ' : un élément le recouvre → ' + r.top); return false; }
      await B.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y });
      await B.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'left', clickCount: 1 });
      await sleep(90); await B.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'left', clickCount: 1 });
      return true;
    }
    note('contrôle-absent', (what || sel) + ' : introuvable dans la page'); return false;
  }
  return { click };
}
const G = (k, id, extra) => `[data-act="g"][data-k="${k}"]` + (id !== undefined ? `[data-id="${id}"]` : '') + (extra || '');

async function browserAct(ui, S, P, me, note) {
  const g = S.g, a = P.act, al = S.players.map(p => p.id).filter(i => g.alive[i]), oth = al.filter(i => i !== me), wolves = P.wolves || [];
  const k = a.kind; kindsUI.add(k);
  const C = (sel, what) => ui.click(sel, k + ' → ' + (what || sel));
  switch (k) {
    case 'voleur': return a.forced || Math.random() < .5 ? C(G('steal', undefined, `[data-idx="${Math.random() < .5 ? 0 : 1}"]`), 'échanger') : C(G('keep'), 'garder');
    case 'cupidon': { const x = pk(al), y = pk(al.filter(i => i !== x)); if (!await C(G('sel', x), 'amoureux 1')) return false; if (!await C(G('sel', y), 'amoureux 2')) return false; return C(G('cupok'), 'lier'); }
    case 'fratrie': return a.done ? null : C(G('fratok'));
    case 'enfant': return C(G('child', pk(oth)));
    case 'comedien': return a.cards && a.cards.length && Math.random() < .7 ? C(G('com', undefined, `[data-card="${pk(a.cards)}"]`), 'carte') : C(G('compass'));
    case 'salvateur': return C(G('salv', pk(al.filter(i => i !== a.last))));
    case 'voyante': return C(G('voy', pk(oth)));
    case 'renard': return C(G('fox', pk(oth)));
    case 'corbeau': return Math.random() < .3 ? C(G('crow', 'none'), 'personne') : C(G('crow', pk(oth)));
    case 'loups': return a.voted ? null : (Math.random() < .08 ? C(G('wolfnone')) : C(G('wolf', pk(al.filter(i => !wolves.includes(i))))));
    case 'convert': return a.done ? null : (Math.random() < .6 ? C(G('conv')) : C(G('convpass')));
    case 'mute': return Math.random() < .4 ? C(G('mutepass')) : C(G('mute', pk(a.cands)));
    case 'loupblanc': { const t = al.filter(i => i !== me && wolves.includes(i)); return Math.random() < .5 || !t.length ? C(G('lbpass')) : C(G('lb', pk(t))); }
    case 'sorciere':
      if (a.heal && a.victim && Math.random() < .5) return C(G('heal'));
      if (a.poison && Math.random() < .35) { if (!await C(G('poisonmode'), 'empoisonner…')) return false; return C(G('pois', pk(oth)), 'cible du poison'); }
      return C(G('done'));
    case 'flute': { const c = [...a.cands], n = Math.min(2, c.length), ch = []; while (ch.length < n) { const x = pk(c.filter(i => !ch.includes(i))); ch.push(x); } for (const x of ch) if (!await C(G('sel', x), 'enchanté')) return false; return C(G('fluteok'), 'enchanter'); }
    case 'hunter': return C(G('hunt', pk(al)));
    case 'succ': return C(G('succ', pk(oth)));
    case 'bouc': { for (const x of al) if (!await C(G('sel', x), 'votant')) return false; return C(G('boucok'), 'valider'); }
    case 'servante': return Math.random() < .5 ? C(G('servtake')) : C(G('servno'));
    case 'tiebreak': return C(G('tie', pk(a.tied)));
    case 'dayvote': { if (a.voted) return null; const pool = a.rv ? oth.filter(i => a.rv.includes(i)) : oth; return C(G('dv', pk(pool))); }
    case 'defense': return a.self ? C(G('enddef'), 'fin de défense') : null;
  }
  note('kind-inconnu', 'type d\'action sans scénario de clic : ' + k); return null;
}

/* ---------- Une partie ---------- */
async function runGame(B, ui, sc, rep) {
  const tag = `#${sc.n}.${rep}`, issues = [], t0 = Date.now();
  const note = (kind, msg) => { issues.push({ tag, kind, msg }); allIssues.push({ tag, kind, msg, sc: sc.name }); console.log(`   ⚠ [${kind}] ${msg}`); };
  const ui2 = makeUI(B, note);
  const res = { tag, name: sc.name, role: '?', winner: null, nights: null, secs: 0, status: 'ok' };
  let bots = [];
  try {
    B.errors.length = 0;
    await B.send('Page.navigate', { url: SITE + '/?r=' + Date.now() });
    await until(() => B.ev(`!!document.querySelector('[data-act=create]')`), 30000, 'page d\'accueil');
    await B.ev(`window.__toasts=[]; const o=window.toast; window.toast=function(m){window.__toasts.push(String(m)); return o.apply(this,arguments)}; document.querySelector('#name').value='Aziz'; document.querySelector('#size').value='4'; true`);
    if (!await ui2.click('[data-act=create]', 'Créer une salle')) throw new Error('création impossible');
    const code = await until(() => B.ev(`typeof S!=='undefined' && S && S.code`), 90000, 'création de salle');
    const me = await B.ev(`me`);
    for (let i = 1; i <= 3; i++) bots.push(await mkBot(i, code, note));
    await until(() => B.ev(`S.phase==='roles'`), 15000, 'phase des rôles');

    // choix des rôles par clics réels
    for (const [id, n] of Object.entries(sc.roles)) for (let k = 0; k < n; k++) if (!await ui2.click(`[data-act="role"][data-id="${id}"][data-d="1"]`, 'rôle +' + id)) throw new Error('carte rôle ' + id);
    const need = Object.values(sc.roles).reduce((a, b) => a + b, 0); let tot = 0; for (let w = 0; w < 50; w++) { tot = await B.ev(`Object.values(S.roles).reduce((a,b)=>a+b,0)`); if (tot === need) break; await sleep(150); }
    if (tot !== need) note('roles', `rôles choisis ${tot} ≠ attendus ${need}`);
    if (!await ui2.click('[data-act=lock]', 'Valider les rôles')) throw new Error('verrouillage des rôles');
    await until(() => B.ev(`S.phase==='vote'`), 10000, 'élection du chef');
    const chiefId = sc.chief === 'me' ? me : bots[0].id;
    bots.forEach(b => tx(b, { t: 'vote', target: chiefId }));
    if (!await ui2.click(`[data-act="vote"][data-id="${chiefId}"]`, 'vote chef')) throw new Error('vote du chef');
    await until(() => B.ev(`S.phase==='play'`), 15000, 'phase play');
    if (!await ui2.click('[data-act=start]', 'Lancer la nuit')) throw new Error('lancement');
    await until(() => B.ev(`S.phase==='game'`), 15000, 'début de partie');

    // boucle de jeu
    const bsent = new Map(); let lastSig = '', lastChange = Date.now(), ended = false, got = new Map(), noEff = new Set();
    while (Date.now() - t0 < 200000) {
      const st = JSON.parse(await B.ev(`JSON.stringify({S,P:PV,me})`)); const S = st.S; if (!S || !S.g) { await sleep(200); continue; }
      const g = S.g;
      if (res.role === '?' && st.P && st.P.role) { res.role = st.P.role; rolesUI.add(res.role); }
      bots.forEach(b => b.P && b.P.role && rolesSeen.add(b.P.role)); if (st.P && st.P.role) rolesSeen.add(st.P.role);
      if (g.step === 'end') { ended = true; res.winner = g.winner; res.nights = g.night; break; }
      const sig = JSON.stringify([g.step, g.night, g.sub, g.actor, g.vround, g.def && g.def.cur, g.log.length, st.P && st.P.act ? st.P.act.kind + (st.P.act.voted || '') + (st.P.act.done || '') : '-', bots.map(b => b.P && b.P.act ? b.P.act.kind + (b.P.act.voted || '') + (b.P.act.done || '') : '-')]);
      if (sig !== lastSig) { lastSig = sig; lastChange = Date.now(); }
      if (Date.now() - lastChange > 25000) {
        res.status = 'BLOQUÉ'; await B.shot(`live_bloque_${sc.n}_${rep}`);
        const dump = { step: g.step, sub: g.sub, actor: g.actor, night: g.night, chief: S.chief, log: g.log.slice(-6), browser: { role: st.P && st.P.role, act: st.P && st.P.act }, bots: bots.map(b => ({ role: b.P && b.P.role, act: b.P && b.P.act })) };
        fs.writeFileSync(path.join(OUT, `live_bloque_${sc.n}_${rep}.json`), JSON.stringify(dump, null, 1));
        note('BLOQUÉ', 'plus aucun progrès depuis 25 s : ' + JSON.stringify({ step: g.step, sub: g.sub, actor: g.actor, browserAct: st.P && st.P.act && st.P.act.kind, bots: dump.bots.map(x => x.act && x.act.kind) })); break;
      }
      // toasts / erreurs
      const toasts = JSON.parse(await B.ev(`JSON.stringify(window.__toasts.splice(0))`)); toasts.forEach(m => { if (!/Code copié/.test(m)) note('toast', m); });

      // le navigateur joue (vrais clics)
      if (g.step === 'talk') {
        if (S.chief === st.me) {
          const k = 'talk' + g.night; if (!bsent.has(k)) { bsent.set(k, 1); const t = pk(S.players.filter(p => g.alive[p.id]));
            if (Math.random() < .6) await ui2.click(`[data-act="speak"][data-id="${t.id}"]`, 'donner la parole'); await sleep(300);
            if (st.P && st.P.canSecond && Math.random() < .5) await ui2.click(G('second'), 'second vote (juge)');
            await ui2.click('[data-act=tovote]', 'Passer au vote'); }
        }
      } else if (st.P && st.P.act) {
        const a = st.P.act, key = JSON.stringify([g.step, g.night, g.vround, a, g.def && g.def.cur]);
        const ctl = await B.ev(`document.querySelectorAll('#app [data-act="g"]').length`);
        if (!ctl && !(a.kind === 'defense' && !a.self) && !a.done && !a.voted) { const nk = 'noctl' + key; if (!noEff.has(nk)) { noEff.add(nk); note('aucun-contrôle', `action ${a.kind} attendue mais aucun bouton affiché`); await B.shot(`live_noctl_${sc.n}_${rep}_${a.kind}`); } }
        const last = bsent.get(key);
        if (!last || Date.now() - last.t > 3500) {
          const cnt = (last ? last.n : 0) + 1; bsent.set(key, { t: Date.now(), n: cnt });
          if (cnt === 4) note('sans-effet', `l'action « ${a.kind} » ne passe pas après 3 essais`);
          if (g.step === 'defense' && a.self) await sleep(900);
          const r = await browserAct(ui2, S, st.P, st.me, note); if (r) kindsAll.add(a.kind);
        }
      } else if (st.P && st.P.canSpy && Math.random() < .1) { await ui2.click(G('spy'), 'espionner'); }

      // les bots jouent
      for (const b of bots) {
        if (!b.S || !b.S.g) continue; const bg = b.S.g;
        if (bg.step === 'talk' && b.S.chief === b.id) { const k = 'talk' + bg.night; if (!b.sent.has(k)) { b.sent.set(k, 1); setTimeout(() => { if (Math.random() < .6) tx(b, { t: 'speak', id: pk(b.S.players.filter(p => bg.alive[p.id])).id }); setTimeout(() => tx(b, { t: 'tovote' }), 300); }, 400); } continue; }
        if (!b.P || !b.P.act) continue;
        const mv = botMove(b.S, b.P, b.id); if (!mv) continue;
        const key = JSON.stringify([bg.step, bg.night, bg.vround, b.P.act, bg.def && bg.def.cur]);
        const last = b.sent.get(key); if (last && Date.now() - last < 2500) continue; b.sent.set(key, Date.now());
        kindsAll.add(b.P.act.kind); tx(b, { t: 'act', ...mv });
      }
      await sleep(150);
    }
    if (!ended && res.status === 'ok') { res.status = 'TIMEOUT'; note('TIMEOUT', 'partie non terminée en 200 s'); }
    if (ended) {
      await sleep(1500); await B.shot(`live_fin_${sc.n}_${rep}`);
      const endTxt = await B.ev(`(document.querySelector('.banner.big')||{}).textContent||''`);
      if (!endTxt) note('fin', 'écran de fin sans bannière de résultat');
    }
    B.errors.forEach(e => note('js', e));
  } catch (e) { res.status = 'ERREUR'; note('ERREUR', e.message); await B.shot(`live_erreur_${sc.n}_${rep}`); }
  bots.forEach(b => { try { b.ws.close(); } catch (e) {} });
  res.secs = Math.round((Date.now() - t0) / 1000); res.issues = issues.length; results.push(res);
  console.log(`   → ${res.status} · rôle du navigateur : ${res.role} · vainqueur : ${res.winner} · nuits : ${res.nights} · ${res.secs}s · ${issues.length} problème(s)`);
}

(async () => {
  if (!CHROME) { console.log('Chrome introuvable'); process.exit(1); }
  console.log(`\n=== TEST LIVE · site ${SITE} · serveur ${WSURL} · ${REPS} partie(s) par composition ===`);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'loup-live-'));
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${CDP}`, '--remote-allow-origins=*', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--mute-audio', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
  const done = code => { try { chrome.kill(); } catch (e) {} setTimeout(() => process.exit(code), 300); };
  try {
    const B = await openCDP(), ui = null;
    for (const sc of SC) { if (ONLY && !ONLY.includes(sc.n)) continue;
      for (let rep = 1; rep <= REPS; rep++) { console.log(`\n▶ #${sc.n}.${rep}  ${sc.name}  (chef : ${sc.chief === 'me' ? 'navigateur' : 'bot'})`); await runGame(B, ui, sc, rep); if (process.env.KIND && kindsAll.has(process.env.KIND) && kindsUI.has(process.env.KIND)) break; } }
    console.log('\n================ RÉSUMÉ ================');
    results.forEach(r => console.log(`${r.status === 'ok' ? '✓' : '✗'} ${r.tag} ${r.name} | rôle navigateur=${r.role} | ${r.winner} | ${r.secs}s | problèmes=${r.issues}`));
    console.log('Rôles joués PAR LE NAVIGATEUR (clics réels) : ' + [...rolesUI].sort().join(', '));
    console.log('Types d\'actions cliqués dans l\'UI : ' + [...kindsUI].sort().join(', '));
    console.log('Rôles vus au total (tous joueurs) : ' + rolesSeen.size + '/28 → ' + [...rolesSeen].sort().join(', '));
    console.log('\nPROBLÈMES (' + allIssues.length + ') :'); const seen = new Set();
    allIssues.forEach(i => { const k = i.kind + '|' + i.msg; if (seen.has(k)) return; seen.add(k); console.log(` - ${i.tag} [${i.kind}] ${i.msg}`); });
    fs.writeFileSync(path.join(OUT, 'live_rapport.json'), JSON.stringify({ results, issues: allIssues, rolesUI: [...rolesUI], kindsUI: [...kindsUI], rolesSeen: [...rolesSeen] }, null, 1));
    done(allIssues.length ? 1 : 0);
  } catch (e) { console.log('ÉCHEC GLOBAL', e.stack || e.message); done(2); }
})();
