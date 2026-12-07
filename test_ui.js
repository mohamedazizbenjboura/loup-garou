'use strict';
/* =====================================================================
   TEST D'INTERFACE — vrai Chrome (headless) + 5 bots WebSocket
   Le navigateur est le joueur n°1 (hôte) : il crée la salle, choisit les rôles, vote,
   puis la partie est jouée jusqu'au bout. On vérifie :
     · l'infobulle des cartes de rôle au survol          · aucune erreur JavaScript
     · cinématiques nuit 1 / nuit 2 / aube / mort / défense / revote / fin
     · musique, hurlement de loup, bruit de mort, cloche  (compteurs FX.played / FX.history)
   Captures d'écran dans ./screenshots
   Lancer :  node test_ui.js
   ===================================================================== */
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const WebSocket = require('ws');
const server = require('./server.js');
const PORT = 3998, CDP = 9333;
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium']
  .find(p => fs.existsSync(p));
const OUT = path.join(__dirname, 'screenshots'); fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = []; let failed = 0;
function check(name, cond, extra) { results.push([name, !!cond, extra]); if (!cond) failed++; console.log((cond ? '  ✓ ' : '  ✗ ') + name + (extra && !cond ? '  → ' + extra : '')); }
async function until(fn, ms, label) { const t0 = Date.now(); for (;;) { let v; try { v = await fn(); } catch (e) { v = null; } if (v) return v; if (Date.now() - t0 > ms) throw new Error('délai dépassé : ' + label); await sleep(120); } }
const getJSON = url => new Promise((res, rej) => http.get(url, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej));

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
  const shot = async name => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.data, 'base64')); };
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  return { send, ev, shot, errors, ws };
}

/* ---------- Intelligence des joueurs (bots + navigateur) ---------- */
function decide(S, P, id) {
  const g = S.g; if (!g || !P || !P.act) return null;
  const a = P.act, al = S.players.map(p => p.id).filter(i => g.alive[i]), oth = al.filter(i => i !== id), pk = arr => arr[Math.floor(Math.random() * arr.length)];
  switch (a.kind) {
    case 'voleur': return a.forced ? { do: 'take', idx: 0 } : { do: 'keep' };
    case 'cupidon': return { a: al[0], b: al[1] };
    case 'fratrie': return a.done ? null : { do: 'ok' };
    case 'enfant': case 'voyante': case 'renard': case 'succ': return { target: pk(oth) };
    case 'comedien': return { do: 'pass' };
    case 'salvateur': return { target: pk(al.filter(i => i !== a.last)) };
    case 'corbeau': return { target: 'none' };
    case 'loups': return a.voted ? null : { target: pk(al.filter(i => !P.wolves.includes(i))) };
    case 'convert': return a.done ? null : { do: 'pass' };
    case 'mute': return { target: pk(a.cands) };
    case 'loupblanc': return { do: 'pass' };
    case 'sorciere': return { do: 'done' };
    case 'flute': return { a: a.cands[0], b: a.cands[1] };
    case 'hunter': return { target: pk(al) };
    case 'bouc': return { ids: al };
    case 'servante': return { do: 'no' };
    case 'tiebreak': return { target: pk(a.tied) };
    case 'defense': return a.self ? { do: 'enddef' } : null;
    case 'dayvote': {
      if (a.voted) return null;
      const pool = [...(a.rv ? al.filter(i => a.rv.includes(i)) : al)].sort();
      if (!a.round) { const ring = [...al].sort(); let t = ring[(ring.indexOf(id) + 1) % ring.length]; if (a.rv && !a.rv.includes(t)) t = pool.find(i => i !== id); return { target: t }; }   // 1er tour : égalité parfaite
      return { target: pool[0] === id ? pool[1] : pool[0] };                                                                                                           // revote : tous sur le même
    }
  }
  return null;
}

(async () => {
  if (!CHROME) { console.log('Chrome/Edge introuvable : test d\'interface ignoré.'); process.exit(0); }
  console.log('\n── Interface : vrai navigateur + 5 bots  (' + path.basename(CHROME) + ')');
  await new Promise(r => server.listen(PORT, r));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'loup-ui-'));
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${CDP}`, '--remote-allow-origins=*', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--mute-audio', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
  const cleanup = code => { try { chrome.kill(); } catch (e) {} try { server.close(); } catch (e) {} setTimeout(() => process.exit(code), 300); };
  const hardStop = setTimeout(() => { console.log('✗ TIMEOUT global'); cleanup(1); }, 420000);
  try {
    const B = await openCDP();
    await B.send('Page.navigate', { url: `http://localhost:${PORT}/` });
    await until(() => B.ev(`!!document.querySelector('[data-act=create]')`), 15000, 'page d\'accueil');
    await B.shot('01_accueil');
    await B.ev(`document.querySelector('#name').value='Aziz'; document.querySelector('#size').value='8'; document.querySelector('[data-act=create]').click(); true`);
    const code = await until(() => B.ev(`typeof S!=='undefined' && S && S.code`), 15000, 'création de salle');
    check('le navigateur crée une salle', /^[A-Z0-9]{4}$/.test(code), code);
    await B.ev('FX.init(); FX.state()');

    // 7 bots rejoignent (8 joueurs : 2 loups contre 6 -> la partie dure assez pour voir la nuit 2 et la défense, même avec la règle de parité)
    const bots = [];
    for (let i = 1; i <= 7; i++) {
      const w = new WebSocket(`ws://localhost:${PORT}`), b = { name: 'Bot' + i, ws: w, id: null, S: null, P: null, last: '', lastT: 0 };
      w.on('open', () => w.send(JSON.stringify({ t: 'join', name: b.name, code })));
      w.on('message', raw => { const m = JSON.parse(raw); if (m.t === 'hello') b.id = m.id; if (m.t === 'state') { b.S = m.s; b.P = m.p; } });
      bots.push(b); await sleep(150);
    }
    await until(() => B.ev(`S.phase==='roles'`), 15000, 'phase des rôles');
    ['loup-noir', 'loup', 'voyante', 'sorciere', 'villageois', 'villageois', 'villageois', 'villageois'].forEach(id => bots[0].ws.send(JSON.stringify({ t: 'role', id, d: 1 })));
    await until(() => B.ev(`Object.values(S.roles).reduce((a,b)=>a+b,0)===8`), 10000, '8 rôles choisis');
    await sleep(400);
    await B.shot('02_choix_des_roles');

    // Infobulle au survol d'une carte de rôle
    const pos = await B.ev(`(() => { const el=[...document.querySelectorAll('.role')].find(e=>e.textContent.includes('Loup Noir')); el.scrollIntoView({block:'center'}); const r=el.getBoundingClientRect(); return {x:r.left+r.width/2, y:r.top+r.height/2}; })()`);
    await sleep(200);
    const before = await B.ev(`(() => { const el=[...document.querySelectorAll('.role')].find(e=>e.textContent.includes('Loup Noir')); return getComputedStyle(el.querySelector('.tip')).opacity; })()`);
    await B.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pos.x, y: pos.y }); await sleep(500);
    const after = await B.ev(`(() => { const el=[...document.querySelectorAll('.role')].find(e=>e.textContent.includes('Loup Noir')); const t=el.querySelector('.tip'); return {o:getComputedStyle(t).opacity, txt:t.textContent}; })()`);
    check('infobulle cachée tant qu\'on ne survole pas la carte', before === '0', before);
    check('infobulle visible au survol de la carte de rôle', after.o === '1', after.o);
    check('l\'infobulle explique le pouvoir du rôle', /silence/i.test(after.txt), after.txt);
    await B.shot('03_infobulle_role');
    await B.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });

    // Chaque carte de rôle a bien une infobulle
    const nTips = await B.ev(`[...document.querySelectorAll('.role')].filter(e=>e.querySelector('.tip') && e.querySelector('.tip').textContent.length>30).length`);
    check('les 28 cartes de rôle ont une infobulle', nTips === 28, nTips);

    // Verrouillage des rôles puis élection du Chef (tous votent Bot1)
    await B.ev(`document.querySelector('[data-act=lock]').click(); true`);
    await until(() => B.ev(`S.phase==='vote'`), 10000, 'élection du chef');
    bots.forEach(b => b.ws.send(JSON.stringify({ t: 'vote', target: bots[0].id })));
    await until(() => B.ev(`!!document.querySelector('[data-act=vote]')`), 5000, 'cartes de vote');
    await B.ev(`document.querySelector('[data-act=vote][data-id="${bots[0].id}"]').click(); true`);
    await until(() => B.ev(`S.phase==='play'`), 10000, 'phase play');
    await sleep(300); await B.shot('04_avant_la_nuit');
    await B.ev(`document.querySelector('[data-act=start]').click(); true`);
    await until(() => B.ev(`S.phase==='game'`), 10000, 'début de partie');

    /* ---------- Partie complète ---------- */
    const all = [{ name: 'Aziz', state: async () => JSON.parse(await B.ev(`JSON.stringify({S, P:PV, me})`)), send: m => B.ev(`tx(${JSON.stringify({ t: 'act', ...m })}); true`), tovote: () => B.ev(`tx({t:'tovote'}); true`), last: '', lastT: 0 },
      ...bots.map(b => ({ name: b.name, state: async () => ({ S: b.S, P: b.P, me: b.id }), send: async m => b.ws.send(JSON.stringify({ t: 'act', ...m })), tovote: async () => b.ws.send(JSON.stringify({ t: 'tovote' })), last: '', lastT: 0 }))];
    const seen = new Set(), cines = new Set(), steps = new Set(); let ended = false; const t0 = Date.now();
    while (!ended && Date.now() - t0 < 360000) {
      for (const p of all) {
        const { S, P, me } = await p.state(); if (!S || !S.g) continue;
        const g = S.g; if (g.step === 'end') { ended = true; break; }
        if (g.step === 'talk' && S.chief === me) { const k = 'tv' + g.night + p.name; if (!seen.has(k)) { seen.add(k); await p.tovote(); } continue; }
        const m = decide(S, P, me); if (!m) continue;
        const key = JSON.stringify([g.step, g.night, g.vround, P.act, g.def && g.def.cur]);
        if (key === p.last && Date.now() - p.lastT < 2500) continue;
        p.last = key; p.lastT = Date.now();
        if (p.name === 'Aziz' && g.step === 'defense') await sleep(1600);     // laisse voir la cinématique de défense
        if (p.name !== 'Aziz') { for (let i = 0; i < 200 && await B.ev(`!!(NARR.busy() || FX.busy())`); i++) { const c = await B.ev(`(document.querySelector('#cine.on')||{}).className||''`); const ck = c.replace('on ', '').trim(); if (ck) cines.add(ck); await sleep(150); } await sleep(450); }   // comme les vrais robots du serveur : jamais d'action par-dessus la voix du Narrateur ou une cinématique
        await p.send(m);
      }
      // captures d'écran des moments clés
      const st = JSON.parse(await B.ev(`JSON.stringify({step:S.g.step, night:S.g.night, vround:S.g.vround, rv:S.g.rv, cine:(document.querySelector('#cine.on')||{}).className||'', act:!!(PV&&PV.act), muted:S.g.muted})`));
      steps.add(st.step);
      const ck = st.cine.replace('on ', '').trim();
      if (ck && !cines.has(ck + st.night)) { cines.add(ck + st.night); cines.add(ck); await sleep(ck === 'kill' ? 700 : 1300); await B.shot('cine_' + ck + (ck.startsWith('night') ? '_' + st.night : '')); }
      if (st.step === 'defense' && !seen.has('shot-def')) { seen.add('shot-def'); await sleep(2500); await B.shot('05_defense'); }
      if (st.step === 'dayvote' && st.vround > 0 && !seen.has('shot-rv')) { seen.add('shot-rv'); await sleep(2500); await B.shot('06_revote'); }
      if (st.step === 'night' && st.act && !st.cine && !seen.has('shot-na')) { seen.add('shot-na'); await B.shot('07_action_de_nuit'); }
      if (st.step === 'dayvote' && st.vround === 0 && !st.cine && !seen.has('shot-v1')) { seen.add('shot-v1'); await B.shot('05a_vote'); }
      await sleep(120);
    }
    check('la partie va jusqu\'au bout (fin de partie atteinte)', ended, [...steps].join(','));
    // la cinématique de fin arrive après celle de la dernière mort (~2,7 s)
    const endK = await until(() => B.ev(`(()=>{const c=document.querySelector('#cine.on'); return c && /win|lose/.test(c.className) ? c.className.replace('on','').trim() : ''})()`), 9000, 'cinématique de fin').catch(() => '');
    if (endK) cines.add(endK);
    await sleep(1400);
    await B.shot('08_fin_de_partie');

    /* ---------- Vérifications finales ---------- */
    const fx = JSON.parse(await B.ev(`JSON.stringify({state:FX.state(), played:FX.played, history:FX.history})`));
    check('le moteur audio tourne dans le navigateur (AudioContext running)', fx.state === 'running', fx.state);
    check('musique : ambiance de nuit', fx.history.includes('night'), fx.history.join('>'));
    check('musique : ambiance du jour', fx.history.includes('day'), fx.history.join('>'));
    check('musique : tension (défense / vote)', fx.history.includes('tension'), fx.history.join('>'));
    check('musique : thème de fin de partie', fx.history.includes('victory') || fx.history.includes('defeat'), fx.history.join('>'));
    check('hurlement du loup joué', (fx.played.howl || 0) >= 1, JSON.stringify(fx.played));
    check('bruit de mort joué', (fx.played.kill || 0) >= 1, JSON.stringify(fx.played));
    check('cloche de l\'aube jouée', (fx.played.bell || 0) >= 1, JSON.stringify(fx.played));
    check('cinématique NUIT 1', cines.has('night1'), [...cines].join(','));
    check('cinématique NUIT 2 (lune de sang)', cines.has('night'), [...cines].join(','));
    check('cinématique du lever du jour', cines.has('dawn'), [...cines].join(','));
    check('cinématique de mort', cines.has('kill'), [...cines].join(','));
    check('cinématique de défense', cines.has('defense'), [...cines].join(','));
    check('phase de défense jouée', steps.has('defense'), [...steps].join(','));
    check('cinématique de fin de partie', cines.has('win') || cines.has('lose'), [...cines].join(','));
    /* ---------- Le Narrateur : la voix du jeu, en français ---------- */
    const nr = JSON.parse(await B.ev(`JSON.stringify({st:NARR.stats(), said:NARR.said, bar:!!document.getElementById('narr'), enabled:NARR.enabled})`));
    check('le Narrateur est activé par défaut', nr.enabled);
    check('le Narrateur a raconté la partie (15 phrases ou plus)', nr.st.said >= 15, nr.st.said);
    check('narrateur : introduction de la première nuit', nr.said.some(s => /premi.re nuit/i.test(s)), nr.said.slice(0, 3).join(' | '));
    check('narrateur : réveil des Loups-Garous', nr.said.some(s => /Loups-Garous se r.veillent/.test(s)));
    check('narrateur : lever du soleil', nr.said.some(s => /Le soleil se l.ve/.test(s)));
    check('narrateur : annonce d une mort avec le rôle révélé', nr.said.some(s => /C.était (un|une) /.test(s)));
    check('narrateur : annonce de la victoire', nr.said.some(s => /Victoire/.test(s)), nr.said.slice(-2).join(' | '));
    check('narrateur : sous-titres affichés (#narr)', nr.bar);
    check('narrateur : phrases en français uniquement', !nr.said.some(s => /\b(the|you|wolves|died|killed)\b/i.test(s)));
    console.log('   narrateur : voix = ' + (nr.st.voice || 'aucune voix française dans ce Chrome (sous-titres seuls)') + ' · dites ' + nr.st.spoken + ', abandonnées ' + nr.st.dropped);
    // Rendu fixe de chaque cinématique (déclenchée directement, capturée à délai constant)
    for (const [k, o] of [['kill', { title: 'Bot2', sub: 'Le village pleure l\'un des siens' }], ['night', { night: 2 }], ['night1', { night: 1 }], ['lock', { title: '🔒 VOTE VERROUILLÉ', sub: 'Bot2 · Bot3' }], ['defense', { title: 'Bot2', sub: 'Il prend la parole pour se défendre' }]]) {
      await B.ev(`FX.cinematic(${JSON.stringify(k)}, ${JSON.stringify(o)}); true`); await sleep(['kill', 'lock', 'defense'].includes(k) ? 900 : 1600);
      const vis = await B.ev(`!!document.querySelector('#cine.on') && getComputedStyle(document.querySelector('#cine')).opacity`);   // mesuré AVANT la capture (qui peut prendre 1 s) : la cinématique dure 2,2 à 2,6 s
      await B.shot('v_' + k + (k === 'night' ? '2' : ''));
      check('cinématique « ' + k + ' » visible à l\'écran', vis && Number(vis) > 0.5, vis);
    }
    check('aucune erreur JavaScript dans le navigateur', B.errors.length === 0, B.errors.slice(0, 3).join(' | '));
  } catch (e) { check('exécution du test d\'interface', false, e.stack || e.message); }
  clearTimeout(hardStop);
  console.log(`\n${failed ? '✗' : '✓'} interface : ${results.length - failed} réussis, ${failed} échoués   (captures : ${OUT})`);
  cleanup(failed ? 1 : 0);
})();
