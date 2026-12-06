/* =====================================================================
   FX — musique, bruitages et cinématiques (100 % synthétisés, aucun fichier audio)
   API : FX.init() · FX.music(mode) · FX.onState(prev, S, me) · FX.toggle() · FX.howl() · FX.kill() ...
   ===================================================================== */
(function () {
  'use strict';
  const FX = window.FX = { mode: null, enabled: true };
  let ctx, master, musicBus, sfxBus, verb, noiseBuf, sched = null, step = 0, nextT = 0, live = [];
  try { FX.enabled = localStorage.getItem('lg_sound') !== '0'; } catch (e) {}
  const rnd = (a, b) => a + Math.random() * (b - a), pick = a => a[Math.floor(Math.random() * a.length)];
  const played = FX.played = {}, count = k => { played[k] = (played[k] || 0) + 1; }, history = FX.history = [];   // pour les tests
  FX.state = () => ctx ? ctx.state : 'none';

  /* ---------- Moteur audio ---------- */
  FX.init = function () {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return true; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = FX.enabled ? 0.9 : 0;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
    master.connect(comp); comp.connect(ctx.destination);
    musicBus = ctx.createGain(); musicBus.gain.value = FX.ducked ? 0.2 : 0.55; sfxBus = ctx.createGain(); sfxBus.gain.value = 1;
    // réverbération (impulsion bruitée qui décroît)
    const len = ctx.sampleRate * 2.8, imp = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = imp.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6); }
    verb = ctx.createConvolver(); verb.buffer = imp; const vg = ctx.createGain(); vg.gain.value = 0.38; verb.connect(vg); vg.connect(master);
    musicBus.connect(master); musicBus.connect(verb); sfxBus.connect(master); sfxBus.connect(verb);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = noiseBuf.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    if (FX.mode) { const m = FX.mode; FX.mode = null; FX.music(m); }
    return true;
  };
  const ok = () => !!ctx && FX.enabled;
  // Le Narrateur parle : on baisse la musique (FX.duck(true)), puis on la remonte (FX.duck(false))
  FX.ducked = false;
  FX.duck = function (on) {
    FX.ducked = !!on; if (!ctx || !musicBus) return;
    const t = ctx.currentTime; musicBus.gain.cancelScheduledValues(t); musicBus.gain.setTargetAtTime(on ? 0.2 : 0.55, t, 0.25);
  };
  FX.toggle = function () {
    FX.enabled = !FX.enabled; try { localStorage.setItem('lg_sound', FX.enabled ? '1' : '0'); } catch (e) {}
    if (ctx) master.gain.linearRampToValueAtTime(FX.enabled ? 0.9 : 0, ctx.currentTime + 0.25);
    return FX.enabled;
  };
  function tone(type, f0, t, dur, vol, o = {}) {
    const osc = ctx.createOscillator(), g = ctx.createGain(); let out = osc;
    osc.type = type; osc.frequency.setValueAtTime(f0, t);
    if (o.f1) osc.frequency.exponentialRampToValueAtTime(o.f1, t + (o.glide || dur));
    if (o.detune) osc.detune.value = o.detune;
    if (o.lp) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.lp; osc.connect(f); out = f; }
    const a = o.a || 0.01;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    out.connect(g); g.connect(o.bus || musicBus); osc.start(t); osc.stop(t + dur + 0.05); return g;
  }
  function noise(t, dur, vol, o = {}) {
    const s = ctx.createBufferSource(), g = ctx.createGain(), f = ctx.createBiquadFilter();
    s.buffer = noiseBuf; s.loop = true; f.type = o.type || 'bandpass'; f.Q.value = o.q || 1;
    f.frequency.setValueAtTime(o.f0 || 1000, t); if (o.f1) f.frequency.exponentialRampToValueAtTime(o.f1, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + (o.a || 0.01)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(o.bus || sfxBus); s.start(t, Math.random()); s.stop(t + dur + 0.05); return g;
  }

  /* ---------- Musiques (générées en direct) ---------- */
  const A_PHRYG = [110, 116.5, 130.8, 146.8, 164.8, 174.6, 196], PENTA = [261.6, 293.7, 329.6, 392, 440, 523.3];
  const CHORDS = [[110, 130.8, 164.8], [87.3, 110, 130.8], [130.8, 164.8, 196], [98, 123.5, 146.8]];
  const MODES = {
    lobby: { bpm: 60, drone: [55, 82.4], lp: 220, tick(t, s) { if (s % 8 === 0) tone('triangle', pick(A_PHRYG) * 2, t, 3, 0.07, { a: 0.4 }); if (s % 4 === 0) heart(t, 0.35); } },
    night: {
      bpm: 56, drone: [55, 58.3, 82.4], lp: 260,
      tick(t, s) {
        if (s % 4 === 0) { heart(t, 0.55); heart(t + 0.28, 0.35); }
        if (s % 2 === 0 && Math.random() < 0.38) tone('triangle', pick(A_PHRYG) * (Math.random() < .5 ? 2 : 4), t, 3.2, 0.09, { a: 0.25 });
        if (s % 16 === 8) tone('sawtooth', 220, t, 5, 0.05, { f1: 207.6, lp: 500, a: 1.5 });
        if (s % 16 === 0) noise(t, 4.5, 0.05, { f0: 500, f1: 1400, q: 3, a: 2, bus: musicBus });
      }
    },
    day: {
      bpm: 78, drone: null,
      tick(t, s) {
        const c = CHORDS[Math.floor(s / 8) % 4];
        if (s % 8 === 0) { tone('sine', c[0] / 2, t, 3.2, 0.2, { a: 0.05 }); c.forEach((f, i) => tone('triangle', f * 2, t + i * 0.02, 3, 0.05, { a: 0.3 })); }
        if (s % 2 === 0 && Math.random() < 0.7) tone('triangle', pick(PENTA), t, 1.1, 0.08, { a: 0.01 });
      }
    },
    tension: {
      bpm: 104, drone: [55, 77.8], lp: 380,
      tick(t, s) {
        tone('sawtooth', 55, t, 0.28, 0.16, { lp: 300 + (s % 16) * 40, a: 0.005 });
        if (s % 2 === 1) noise(t, 0.09, 0.12, { type: 'highpass', f0: 6000, bus: musicBus });
        if (s % 8 === 0) heart(t, 0.8);
        if (s % 16 === 0) { tone('sawtooth', 220, t, 3, 0.06, { f1: 311, lp: 900, a: 1.2 }); tone('sawtooth', 233, t, 3, 0.05, { f1: 330, lp: 900, a: 1.2 }); }
        if (s % 32 === 24) noise(t, 3, 0.1, { f0: 300, f1: 5000, q: 2, a: 2.8, bus: musicBus });
      }
    },
    victory: {
      bpm: 90, drone: null, once: true,
      tick(t, s) { const seq = [261.6, 329.6, 392, 523.3, 392, 523.3, 659.3, 784]; if (s < 8) tone('triangle', seq[s], t, 1.2, 0.18, { a: 0.01 }); if (s === 0) CHORDS[2].forEach(f => tone('sine', f, t, 5, 0.1, { a: 0.1 })); if (s === 8) [261.6, 329.6, 392, 523.3].forEach(f => tone('triangle', f, t, 5, 0.12, { a: 0.1 })); }
    },
    defeat: {
      bpm: 50, drone: [55, 58.3], lp: 300,
      tick(t, s) { if (s % 4 === 0) heart(t, 0.7); if (s % 8 === 0) tone('sawtooth', pick([110, 116.5, 146.8]), t, 4, 0.08, { lp: 400, a: 0.6 }); }
    }
  };
  function heart(t, v) { tone('sine', 62, t, 0.28, v * 0.9, { f1: 38, glide: 0.2, a: 0.004 }); }
  function stopLive(fade = 1.4) {
    const t = ctx.currentTime; live.forEach(n => { try { n.g.gain.cancelScheduledValues(t); n.g.gain.setValueAtTime(n.g.gain.value, t); n.g.gain.linearRampToValueAtTime(0, t + fade); n.stop(t + fade + 0.1); } catch (e) {} }); live = [];
  }
  FX.music = function (m) {
    if (m === FX.mode) return; FX.mode = m; history.push(m);
    if (!ctx) return;
    clearInterval(sched); sched = null; stopLive();
    const M = MODES[m]; if (!M) return;
    if (M.drone) {
      const lpf = ctx.createBiquadFilter(); lpf.type = 'lowpass'; lpf.frequency.value = M.lp || 250;
      const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 0.07; lg.gain.value = (M.lp || 250) * 0.5; lfo.connect(lg); lg.connect(lpf.frequency); lfo.start();
      const g = ctx.createGain(); g.gain.setValueAtTime(0, ctx.currentTime); g.gain.linearRampToValueAtTime(0.22, ctx.currentTime + 2.5);
      lpf.connect(g); g.connect(musicBus);
      M.drone.forEach((f, i) => { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = (i - 1) * 7; o.connect(lpf); o.start(); live.push({ g, stop: t => o.stop(t) }); });
      live.push({ g, stop: t => lfo.stop(t) });
    }
    step = 0; nextT = ctx.currentTime + 0.15;
    const beat = () => 60 / M.bpm / 2;               // 1 pas = croche
    sched = setInterval(() => {
      if (!ctx || FX.mode !== m) return;
      while (nextT < ctx.currentTime + 0.5) { if (!(M.once && step > 24)) M.tick(nextT, step); step++; nextT += beat(); }
    }, 120);
  };

  /* ---------- Bruitages ---------- */
  FX.howl = function () {                           // meute de loups qui hurle
    if (!ok()) return; count('howl'); const t0 = ctx.currentTime + 0.05;
    [[0, 1, 0.34], [0.8, 0.82, 0.24], [1.5, 1.22, 0.16]].forEach(([d, k, v]) => {
      const t = t0 + d, o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sawtooth'; o2.type = 'triangle';
      [o, o2].forEach((x, i) => { const f = x.frequency; f.setValueAtTime(230 * k, t); f.exponentialRampToValueAtTime(540 * k, t + 1); f.setValueAtTime(540 * k, t + 1.5); f.exponentialRampToValueAtTime(420 * k, t + 2.5); f.exponentialRampToValueAtTime(250 * k, t + 3.9); });
      const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 5.2; lg.gain.value = 9 * k; lfo.connect(lg); lg.connect(o.frequency); lg.connect(o2.frequency); lfo.start(t); lfo.stop(t + 4.2);
      const f1 = ctx.createBiquadFilter(), f2 = ctx.createBiquadFilter(), sum = ctx.createGain();
      f1.type = f2.type = 'bandpass'; f1.frequency.value = 650 * k; f2.frequency.value = 1150 * k; f1.Q.value = f2.Q.value = 5;
      o.connect(f1); o2.connect(f1); o.connect(f2); f1.connect(sum); f2.connect(sum); sum.connect(g);
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + 0.7); g.gain.setValueAtTime(v, t + 2.4); g.gain.exponentialRampToValueAtTime(0.0001, t + 4);
      g.connect(sfxBus); o.start(t); o2.start(t); o.stop(t + 4.2); o2.stop(t + 4.2);
      noise(t, 3.6, 0.05, { f0: 1700, q: 2, a: 0.8 });
    });
  };
  FX.kill = function () {                           // coup de griffes + chair + thump
    if (!ok()) return; count('kill'); const t = ctx.currentTime + 0.02;
    tone('sine', 150, t, 0.5, 0.95, { f1: 34, glide: 0.4, a: 0.003, bus: sfxBus });
    noise(t, 0.28, 0.7, { f0: 7000, f1: 900, q: 1.5, a: 0.004 });
    noise(t + 0.05, 0.55, 0.55, { type: 'lowpass', f0: 1100, f1: 200, q: 1, a: 0.01 });
    tone('sawtooth', 95, t, 0.7, 0.3, { f1: 38, lp: 500, bus: sfxBus });
    [830, 1330, 2210].forEach(f => tone('square', f, t, 0.18, 0.05, { bus: sfxBus }));
    tone('sawtooth', 780, t + 0.08, 0.7, 0.1, { f1: 170, glide: 0.65, lp: 1500, a: 0.02, bus: sfxBus });   // cri qui s'éteint
    tone('sine', 55, t + 0.1, 2.2, 0.5, { a: 0.05, bus: sfxBus });
  };
  FX.bell = function () {                           // le jour se lève
    if (!ok()) return; count('bell'); const t = ctx.currentTime + 0.05;
    [1, 2.76, 5.4, 8.93].forEach((m, i) => tone('sine', 392 * m, t, 4.5 / (1 + i * 0.7), 0.22 / (1 + i), { a: 0.005, bus: sfxBus }));
    [0, 1.5].forEach(d => [1, 2.76].forEach((m, i) => tone('sine', 392 * m, t + 1.7 + d, 3, 0.12 / (1 + i), { a: 0.005, bus: sfxBus })));
  };
  FX.whoosh = function (up) { if (!ok()) return; const t = ctx.currentTime; noise(t, 1.6, 0.35, { f0: up ? 200 : 4000, f1: up ? 4000 : 200, q: 1.2, a: 0.7 }); };
  FX.gong = function () { if (!ok()) return; count('gong'); const t = ctx.currentTime; [1, 1.5, 2.02, 2.76].forEach((m, i) => tone('sine', 82 * m, t, 4, 0.3 / (1 + i * 0.5), { a: 0.01, bus: sfxBus })); noise(t, 0.3, 0.3, { f0: 800, q: 0.6 }); };
  FX.vote = function () { if (!ok()) return; tone('triangle', 520, ctx.currentTime, 0.18, 0.2, { f1: 780, glide: 0.1, bus: sfxBus }); };
  FX.click = function () { if (!ok()) return; tone('triangle', 330, ctx.currentTime, 0.1, 0.12, { f1: 220, bus: sfxBus }); };
  FX.reveal = function () { if (!ok()) return; const t = ctx.currentTime; [220, 277, 330, 440].forEach((f, i) => tone('triangle', f, t + i * 0.09, 1.4, 0.14, { bus: sfxBus })); };
  FX.sting = function () { if (!ok()) return; count('sting'); const t = ctx.currentTime; tone('sawtooth', 233, t, 1.4, 0.18, { f1: 311, glide: 0.9, lp: 1200, bus: sfxBus }); tone('sawtooth', 220, t, 1.4, 0.18, { f1: 330, glide: 0.9, lp: 1200, bus: sfxBus }); heart(t + 1.1, 0.9); };

  /* ---------- Cinématiques (transitions plein écran, non bloquantes) ---------- */
  let cine = null, cineT = null, busyUntil = 0;
  /* Rythme de la nuit : tant qu'une cinématique est à l'écran (ou programmée), FX.busy() est vrai. app.js le signale au serveur,
     qui n'enchaine ni les actions des robots ni le lever du soleil par-dessus. */
  const hold = ms => { busyUntil = Math.max(busyUntil, Date.now() + ms); };
  FX.busy = () => Date.now() < busyUntil;
  const stars = n => Array.from({ length: n }, () => `<i style="left:${rnd(0, 100).toFixed(1)}%;top:${rnd(0, 70).toFixed(1)}%;animation-delay:${rnd(0, 3).toFixed(1)}s;transform:scale(${rnd(.4, 1.3).toFixed(2)})"></i>`).join('');
  const NIGHT_SUB = { 1: 'Le village s\'endort… les rôles s\'éveillent un à un.', 2: 'Les loups ont goûté au sang… ils reviennent.' };
  const roman = n => { const R = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]; let s = ''; if (n > 39) return String(n); for (const [v, c] of R) while (n >= v) { s += c; n -= v; } return s; };
  /* Paysage de la nuit : crêtes, forêt de pins et village aux fenêtres allumées (SVG généré, aucune image) */
  const pine = (x, y, s) => `<polygon points="${x},${y - 82 * s} ${x + 17 * s},${y - 44 * s} ${x + 8 * s},${y - 44 * s} ${x + 25 * s},${y - 8 * s} ${x + 9 * s},${y - 8 * s} ${x + 9 * s},${y} ${x - 9 * s},${y} ${x - 9 * s},${y - 8 * s} ${x - 25 * s},${y - 8 * s} ${x - 8 * s},${y - 44 * s} ${x - 17 * s},${y - 44 * s}"/>`;
  const house = (x, y, w, h, lit) => `<rect x="${x}" y="${y - h}" width="${w}" height="${h}"/><polygon points="${x - 7},${y - h} ${x + w / 2},${y - h - w * .5} ${x + w + 7},${y - h}"/><rect x="${x + w * .7}" y="${y - h - w * .5}" width="7" height="${w * .38}"/>${lit ? `<rect class="win w${lit}" x="${x + w * .22}" y="${y - h * .68}" width="${w * .22}" height="${h * .3}"/><rect class="win w${(lit % 3) + 1}" x="${x + w * .58}" y="${y - h * .68}" width="${w * .2}" height="${h * .3}"/>` : ''}`;
  const LAND = (() => {
    const far = 'M0 400V248C130 214 250 262 380 236S620 190 760 226 1000 262 1150 220 1420 200 1600 244V400Z';
    const mid = 'M0 400V300C160 262 300 318 470 290S760 250 940 292 1260 322 1400 284 1540 270 1600 286V400Z';
    let p = '';
    [[30, 330, .9], [86, 340, 1.15], [150, 322, .8], [1240, 326, 1], [1310, 338, 1.25], [1380, 322, .85], [1450, 336, 1.1], [1530, 326, .9], [1580, 342, 1.2], [210, 344, 1.3]].forEach(a => { p += pine(...a); });
    let v = '';
    [[560, 356, 46, 30, 1], [630, 360, 38, 24, 2], [700, 358, 52, 34, 3], [790, 362, 42, 26, 1], [860, 357, 48, 32, 2], [940, 361, 40, 25, 3]].forEach(a => { v += house(...a); });
    return `<svg class="land" viewBox="0 0 1600 400" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><path class="far" d="${far}"/><path class="mid" d="${mid}"/><g class="near">${p}${v}<rect x="0" y="362" width="1600" height="40"/></g></svg>`;
  })();
  FX.cinematic = function (kind, o = {}) {
    if (!cine) { cine = document.createElement('div'); cine.id = 'cine'; document.body.appendChild(cine); }
    clearTimeout(cineT); hold(o.ms || 0);
    const night = o.night || 1, big = kind === 'night1', ms = o.ms || ({ night1: 5200, night: 3600, dawn: 3200, kill: 2600, defense: 2400, lock: 2200, win: 5200, lose: 5200 }[kind] || 3000);
    hold(ms);
    const T = o.title || '', S = o.sub || '';
    let h = '';
    if (kind === 'night1' || kind === 'night') {
      h = `<div class="c-night ${kind === 'night' && night >= 2 ? 'blood' : ''} ${big ? 'slow' : ''}"><div class="stars">${stars(70)}</div><div class="aura"></div><div class="moon"><i></i><i></i><i></i></div>${LAND}<div class="mist"></div>
        <div class="wolf">🐺</div><div class="ctitle"><small>${night === 1 ? 'La première nuit' : 'La nuit tombe'}</small><h1><span>Nuit</span> <b>${roman(night)}</b></h1><hr><p>${NIGHT_SUB[night] || 'Qui sera la prochaine victime ?'}</p></div></div>`;
    } else if (kind === 'dawn') {
      h = `<div class="c-dawn"><div class="sun"></div><div class="rays"></div><div class="ctitle"><small>${o.sub || ''}</small><h1>${T || 'LE JOUR SE LÈVE'}</h1></div></div>`;
    } else if (kind === 'kill') {
      h = `<div class="c-kill"><div class="splat"></div><div class="claws"><b></b><b></b><b></b></div><div class="ctitle"><small>${S || 'Une vie s\'éteint…'}</small><h1>${T}</h1></div></div>`;
    } else if (kind === 'defense' || kind === 'lock') {
      h = `<div class="c-def ${kind}"><div class="ctitle"><small>${S}</small><h1>${T}</h1></div></div>`;
    } else if (kind === 'win' || kind === 'lose') {
      h = `<div class="c-end ${kind}"><div class="ctitle"><small>${S}</small><h1>${T}</h1></div></div>`;
    }
    cine.className = ''; cine.innerHTML = ''; void cine.offsetWidth;          // force le redémarrage des animations CSS quand une cinématique en remplace une autre
    cine.className = 'on ' + kind; cine.innerHTML = h; cine.style.setProperty('--ms', ms + 'ms');
    cineT = setTimeout(() => { cine.className = ''; cine.innerHTML = ''; }, ms);
    document.body.classList.add('fxshake'); if (kind === 'kill') setTimeout(() => document.body.classList.remove('fxshake'), 700); else document.body.classList.remove('fxshake');
  };

  /* ---------- Réaction aux changements d'état du jeu ---------- */
  const nm = (S, id) => ((S.players.find(p => p.id === id)) || {}).name || '?';
  let dawnPend = null, dawnTimer = null;
  FX.holdNight = false;                              // vrai entre la fin de la nuit et le lever du soleil : l'écran reste « nuit »
  FX.dawnStart = function () {
    if (!dawnPend) return;
    const f = dawnPend; dawnPend = null; clearTimeout(dawnTimer); FX.holdNight = false;
    try { window.render && window.render(); } catch (e) {}
    f();
  };
  FX.onState = function (prev, S, me) {
    if (!ctx) return;
    const g = S.g, pg = prev && prev.g;
    if (!g) { FX.music('lobby'); return; }
    const newNight = g.step === 'night' && (!pg || pg.step !== 'night' || pg.night !== g.night);
    const dawn = !!pg && pg.step === 'night' && g.step !== 'night' && g.step !== 'end';
    const died = pg ? Object.keys(g.alive).filter(i => pg.alive[i] && !g.alive[i]) : [];
    const names = died.map(i => nm(S, i)).join(' & ');
    // Mort pendant la journée (vote, tir du chasseur…) : bruit de mort + éclaboussure, puis seulement la nuit suivante
    const dayDeath = died.length > 0 && !dawn;
    let nightDelay = 0;
    if (dayDeath) { FX.kill(); FX.cinematic('kill', { title: names, sub: 'Éliminé' }); if (newNight) nightDelay = 2900; }
    if (newNight) {
      hold(nightDelay + (g.night === 1 ? 5200 : 3600));        // la mort du jour puis la nuit se jouent d'abord : les rôles ne se réveillent pas par-dessus
      const go = () => {
        FX.music('night'); FX.whoosh(false); FX.gong();
        FX.cinematic(g.night === 1 ? 'night1' : 'night', { night: g.night });
        if (g.night === 1) setTimeout(() => { if (ok()) FX.howl(); }, 3400);
      };
      nightDelay ? setTimeout(go, nightDelay) : go();
    }
    if (g.step === 'night' && g.cue === 'loups' && !(pg && pg.step === 'night' && pg.night === g.night && pg.cue === 'loups')) setTimeout(() => FX.howl(), newNight ? nightDelay + (g.night === 1 ? 5400 : 3800) : 200);
    if (dawn) {
      /* Le soleil se lève APRÈS le dernier rôle : on attend que le Narrateur ait fini de rendormir le dernier rôle et annonce l'aube (FX.dawnStart, appelé par narrator.js).
         Sans Narrateur : courte pause après la dernière action. Garde-fou si la voix ne répond jamais. */
      const run = () => {
        hold(died.length ? 5400 : 3300);
        FX.music('day'); FX.bell(); FX.whoosh(true);
        FX.cinematic('dawn', { title: 'LE JOUR SE LÈVE', sub: 'Jour ' + g.night });
        if (died.length) setTimeout(() => { FX.kill(); FX.cinematic('kill', { title: names, sub: died.length > 1 ? 'Le village pleure ses morts' : 'Le village pleure l\'un des siens' }); }, 2600);
      };
      clearTimeout(dawnTimer); dawnPend = run; FX.holdNight = true;
      const paced = !!(pg && pg.dawnWait);          // le serveur a déjà attendu la fin de la narration : le soleil se lève tout de suite
      dawnTimer = setTimeout(FX.dawnStart, (window.NARR && window.NARR.enabled) ? 20000 : (paced ? 300 : 3500));   // pause visible entre le dernier rôle et le lever du soleil
    }
    if (g.step === 'defense' && !(pg && pg.step === 'defense' && pg.def && g.def && pg.def.cur === g.def.cur)) {
      FX.music('tension'); FX.sting();
      if (g.def && g.def.cur) FX.cinematic('defense', { title: nm(S, g.def.cur), sub: '🗣️ Il prend la parole pour se défendre', ms: 2200 });
    }
    if (g.step === 'dayvote' && (!pg || pg.step !== 'dayvote' || pg.vround !== g.vround)) {
      FX.music('tension'); if (g.rv) { FX.cinematic('lock', { title: '🔒 VOTE VERROUILLÉ', sub: g.rv.map(i => nm(S, i)).join(' · ') }); FX.gong(); } else if (g.vround > 0) FX.cinematic('lock', { title: 'REVOTE', sub: 'Tout le monde peut être voté' });
    }
    if (g.step === 'talk' && pg && pg.step !== 'talk' && !dawn) FX.music('day');
    if (g.step === 'talk' && !pg) FX.music('day');
    if (g.step === 'end' && !(pg && pg.step === 'end')) {
      const wolves = g.winner === 'loups' || g.winner === 'loup-blanc';
      setTimeout(() => { FX.music(wolves ? 'defeat' : 'victory'); if (wolves) FX.howl(); else FX.bell(); }, died.length ? 2700 : 0);
      const endCine = () => FX.cinematic(wolves ? 'lose' : 'win', { title: { village: 'LE VILLAGE GAGNE', loups: 'LES LOUPS GAGNENT', amoureux: 'L\'AMOUR TRIOMPHE', 'loup-blanc': 'LE LOUP BLANC RÈGNE', flutiste: 'LA FLÛTE ENVOÛTE', ange: 'L\'ANGE S\'ENVOLE', nul: 'PERSONNE NE SURVIT' }[g.winner] || 'FIN', sub: 'Fin de la partie' });
      died.length ? setTimeout(endCine, 2700) : endCine();
    }
  };
})();
