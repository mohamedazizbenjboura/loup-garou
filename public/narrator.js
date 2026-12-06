/* =====================================================================
   NARRATEUR — la voix du jeu, en français
   ---------------------------------------------------------------------
   · script(prev, S, roles)  : fonction PURE. Compare l'ancien et le nouvel état PUBLIC de la partie
                               et renvoie les phrases à dire [{ text, pause, maxAge, kind }].
                               (testable sous Node, aucune donnée privée : seulement ce que tout le monde voit)
   · onState(prev, S, me, roles) : met les phrases en file, les prononce (synthèse vocale du navigateur,
                               voix française) et les affiche en sous-titres. Coupe la musique pendant qu'il parle.
   · toggle() / stop() / stats()

   Comme un vrai meneur de jeu, le narrateur « réveille » chaque rôle présent dans la partie — y compris ceux dont
   le joueur est mort ou n'a plus de pouvoir — pour ne rien révéler (voir `called`).
   ===================================================================== */
(function (root) {
  'use strict';
  const N = {};
  const BROWSER = typeof window !== 'undefined' && typeof document !== 'undefined';

  /* ================================================================
     PARTIE PURE : le texte
     ================================================================ */
  const FEM = new Set(['voyante', 'sorciere', 'petite-fille', 'soeur', 'servante']);
  const rname = (roles, id) => { const r = (roles || []).find(x => x.id === id); return r ? r.name : String(id); };
  const art = (roles, id) => (FEM.has(id) ? 'une ' : 'un ') + rname(roles, id);
  const nm = (S, id) => { const p = (S.players || []).find(x => x.id === id); return p ? p.name : 'quelqu\'un'; };
  const list = a => a.length < 2 ? (a[0] || '') : a.slice(0, -1).join(', ') + ' et ' + a[a.length - 1];
  const plain = l => String(l).replace(/^[^\p{L}\p{N}]+/u, '');             // retire l'emoji du début d'une ligne du journal
  const L = (text, o = {}) => ({ text, pause: o.pause == null ? 450 : o.pause, maxAge: o.maxAge === undefined ? 30000 : o.maxAge, kind: o.kind || 'say' });
  const KEEP = { maxAge: null };                                              // ne jamais abandonner (aube, morts, vote, fin)

  // Ordre des réveils (celui du moteur ; Infect / Loup Noir / Loup Blanc restent « dans » l'étape des loups)
  const STEPS = ['voleur', 'cupidon', 'fratrie', 'enfant', 'comedien', 'salvateur', 'voyante', 'loups', 'sorciere', 'corbeau', 'renard', 'flute'];
  N.STEPS = STEPS;
  const FIRST_NIGHT = new Set(['voleur', 'cupidon', 'fratrie', 'enfant']);
  const fratrieName = roles => {
    const a = []; if ((roles.soeur || 0) >= 2) a.push('Les Sœurs'); if ((roles.frere || 0) >= 2) a.push('Les Frères');
    return a.length > 1 ? 'Les Sœurs et les Frères' : (a[0] || 'Les Frères');
  };
  const WAKE = {
    voleur: () => 'Le Voleur se réveille. Deux cartes reposent au centre du village : il peut échanger la sienne, ou la garder.',
    cupidon: () => 'Cupidon se réveille. De sa flèche, il lie deux villageois par un amour éternel.',
    fratrie: c => `${fratrieName(c.roles)} se réveillent et se reconnaissent.`,
    enfant: () => 'L\'Enfant Sauvage se réveille et choisit son modèle.',
    comedien: () => 'Le Comédien se réveille et choisit le rôle qu\'il jouera cette nuit.',
    salvateur: () => 'Le Salvateur se réveille. Qui va-t-il protéger cette nuit ?',
    voyante: () => 'La Voyante se réveille. Quel secret veut-elle percer ?',
    loups: () => 'Les Loups-Garous se réveillent. Ils désignent leur proie.',
    sorciere: () => 'La Sorcière se réveille. Ses potions sauveront-elles quelqu\'un, ou en condamneront-elles un autre ?',
    corbeau: () => 'Le Corbeau se réveille et désigne celui qui aura deux voix contre lui.',
    renard: () => 'Le Renard se réveille et flaire le village.',
    flute: () => 'Le Joueur de Flûte se réveille et enchante deux villageois.'
  };
  const SLEEP = {
    voleur: () => 'Le Voleur se rendort.',
    cupidon: () => 'Cupidon se rendort. Les deux amoureux sont désormais liés pour la vie.',
    fratrie: c => `${fratrieName(c.roles)} se rendorment.`,
    enfant: () => 'L\'Enfant Sauvage se rendort.',
    comedien: () => 'Le Comédien se rendort.',
    salvateur: () => 'Le Salvateur se rendort.',
    voyante: () => 'La Voyante se rendort.',
    loups: () => 'Les Loups-Garous se rendorment, le museau encore rouge.',
    sorciere: () => 'La Sorcière se rendort.',
    corbeau: () => 'Le Corbeau se rendort.',
    renard: () => 'Le Renard se rendort.',
    flute: () => 'Le Joueur de Flûte se rendort.'
  };
  N.WAKE = WAKE; N.SLEEP = SLEEP;

  // Le narrateur appelle tous les rôles de la composition qui ne sont pas PUBLIQUEMENT morts :
  // jamais de silence qui trahirait une Sorcière sans potion, un Renard déchu, etc.
  function called(step, ctx) {
    const n = ctx.roles || {}, d = ctx.dead || {}, has = id => (n[id] || 0) - (d[id] || 0) > 0;
    if (FIRST_NIGHT.has(step) && ctx.night !== 1) return false;
    switch (step) {
      case 'fratrie': return (n.soeur || 0) >= 2 || (n.frere || 0) >= 2;
      case 'loups': return true;
      case 'flute': return has('flutiste');
      default: return has(step);
    }
  }
  N.called = called;
  const deadCounts = g => { const c = {}; for (const id in g.alive) if (!g.alive[id] && g.rev && g.rev[id]) c[g.rev[id]] = (c[g.rev[id]] || 0) + 1; return c; };

  // Phrases pour passer du réveil `prev` au réveil `cur` (cur = null : fin de la nuit)
  function plan(prev, cur, ctx) {
    const out = [], idx = s => STEPS.indexOf(s);
    const p = prev ? idx(prev) : -1, c = cur ? (idx(cur) >= 0 ? idx(cur) : STEPS.length) : STEPS.length;
    if (prev && p >= 0 && prev !== cur) out.push(L(SLEEP[prev](ctx), { pause: 700, maxAge: 20000, kind: 'sleep' }));
    for (let k = p + 1; k < c; k++) {
      const s = STEPS[k];
      if (called(s, ctx)) out.push(L(WAKE[s](ctx), { pause: ctx.night === 1 ? 2200 : 700, maxAge: 20000, kind: 'ghost' }), L(SLEEP[s](ctx), { pause: ctx.night === 1 ? 700 : 300, maxAge: 20000, kind: 'sleep' }));   // nuits 2+ : réveils « fantômes » plus courts, la voix ne prend pas de retard
    }
    if (cur && idx(cur) >= 0) out.push(L(WAKE[cur](ctx), { pause: 300, maxAge: 20000, kind: 'wake' }));
    return out;
  }
  N.plan = plan;

  const INTRO = n => n === 1
    ? 'La première nuit tombe sur Thiercelieux. Villageois, fermez les yeux. Que chacun découvre en secret son rôle.'
    : [
      'La nuit tombe de nouveau sur Thiercelieux. Villageois, fermez les yeux.',
      'Une nouvelle nuit s\'abat sur le village. Tout le monde ferme les yeux…',
      'Le soleil disparaît derrière les collines. Villageois, endormez-vous… si vous le pouvez.'
    ][n % 3];
  const END = {
    village: 'Les loups sont démasqués ! Le village de Thiercelieux peut enfin dormir en paix. Victoire du village !',
    loups: 'Les Loups-Garous ont dévoré le village. Thiercelieux ne sera plus jamais le même… Victoire des loups !',
    amoureux: 'L\'amour triomphe de tout, même de la haine des loups. Victoire des amoureux !',
    'loup-blanc': 'Le Loup Blanc a trahi sa meute et règne seul sur les ruines du village. Victoire du Loup Blanc !',
    flutiste: 'Au son de la flûte, tout le village est envoûté. Victoire du Joueur de Flûte !',
    ange: 'L\'Ange s\'est sacrifié dès le premier jour, et son âme s\'envole. Victoire de l\'Ange !',
    nul: 'Il ne reste plus personne à Thiercelieux. Cette partie s\'achève sans vainqueur.'
  };
  N.END = END;

  // Lignes du journal public qui méritent d'être dites (le reste est géré par les événements d'étape).
  // 3e valeur `true` : la phrase se dit AVANT l'annonce de la mort (« il s'est déjà défendu : éliminé directement … »)
  const RULES = [
    [/^(.+) a été réduit au silence/, m => `${m[1]} a été réduit au silence par le Loup Noir. Plus un mot, plus de défense !`],
    [/^(.+) était réduit au silence/, m => `${m[1]} avait été réduit au silence : le village l'élimine sans l'entendre.`, true],
    [/^Le Corbeau a désigné (.+) : 2 voix/, m => `Le Corbeau a désigné ${m[1]} : deux voix s'abattront sur lui lors du vote.`],
    [/^L'ours grogne/, () => 'Dans la rue, l\'ours du Montreur grogne… un loup rôde tout près !'],
    [/^L'Ancien est mort/, () => 'L\'Ancien est mort… et les villageois perdent tous leurs pouvoirs !'],
    [/^(.+) est l'Idiot du Village/, m => `${m[1]} est l'Idiot du Village : on l'épargne, mais il ne votera plus.`],
    [/^(.+) était un Loup Ancien/, m => `${m[1]} était un Loup Ancien : il survit cette fois-ci !`],
    [/^(.+) devient Chef du village/, m => `${m[1]} devient le nouveau Chef du village.`],
    [/^Personne n'est désigné/, () => 'Personne n\'est désigné : personne ne meurt aujourd\'hui.'],
    [/^Égalité persistante : personne ne meurt/, () => 'Égalité persistante : personne ne meurt aujourd\'hui.'],
    [/^(.+) s'est déjà défendu/, m => `${m[1]} s'est déjà défendu : le village l'élimine directement.`, true]
  ];
  const ruleMatch = line => { const p = plain(line); for (const [re, f, pre] of RULES) { const m = p.match(re); if (m) return { text: f(m), pre: !!pre }; } return null; };
  const ruleText = line => { const r = ruleMatch(line); return r ? r.text : null; };
  N.ruleText = ruleText;
  // lignes présentes dans `b` mais pas dans `a` (avec multiplicité)
  function newLines(a, b) { const c = {}; (a || []).forEach(x => { c[x] = (c[x] || 0) + 1; }); return (b || []).filter(x => (c[x] > 0 ? (c[x]--, false) : true)); }
  N.newLines = newLines;

  // Annonce de la mort de `id` (le rôle est publiquement révélé à la mort)
  function deathText(S, g, roles, id, mode) {
    const name = nm(S, id), role = g.rev && g.rev[id], tail = role ? ` C'était ${art(roles, role)}.` : '';
    const lines = (g.log || []).map(plain), pre = `${name} est mort (`;
    const line = lines.find(l => l.startsWith(pre)), e = line ? line.indexOf(') — ', pre.length) : -1, cause = e > 0 ? line.slice(pre.length, e) : '';
    if (lines.some(l => l.startsWith(`${name} meurt de chagrin`))) return `${name} meurt de chagrin, le cœur brisé.${tail}`;
    if (cause === 'a fui le village') return `${name} a fui le village.${tail}`;
    if (mode === 'night') {
      if (cause === 'dévoré par les loups') return `${name} a été dévoré par les loups.${tail}`;
      return `${name} a été retrouvé sans vie.${tail}`;
    }
    if (cause === 'vote du village') return `Le village a tranché : ${name} est éliminé.${tail}`;
    if (cause === 'tir du chasseur') return `${name} s'effondre, touché par la balle du Chasseur.${tail}`;
    if (cause === 'bouc émissaire') return `Le Bouc Émissaire paie pour tous : ${name} est éliminé.`;
    return `${name} est mort.${tail}`;
  }

  /* ---------- Le script : (état précédent, état courant) -> phrases ---------- */
  N.script = function (prev, S, roles) {
    roles = roles || [];
    const out = [], say = (t, o) => { if (t) out.push(L(t, o)); };
    const g = S && S.g, pg = prev && prev.g;
    if (!S) return out;

    /* --- avant la partie : salle, rôles, élection du Chef --- */
    if (!g) {
      const ph = S.phase, pph = prev && prev.phase;
      if (ph === 'roles' && pph !== 'roles') say(pph && pph !== 'lobby' ? 'Une nouvelle partie commence ! Choisissez les rôles qui peupleront ce village.' : 'Bienvenue à Thiercelieux, un village paisible… en apparence. Choisissez ensemble les rôles de cette partie.', { kind: 'intro', ...KEEP });
      else if (ph === 'vote' && pph !== 'vote') say('Les rôles sont fixés. Il est temps d\'élire votre Chef : discutez, puis votez.', { kind: 'intro', ...KEEP });
      else if (ph === 'vote' && pph === 'vote' && (S.round || 0) > ((prev && prev.round) || 0)) say('Égalité ! Revotez, mais cette fois uniquement entre les ex æquo.', { kind: 'intro', ...KEEP });
      else if (ph === 'play' && pph !== 'play') say(`${nm(S, S.chief)} est élu Chef du village. Que la partie commence !`, { kind: 'intro', ...KEEP });
      return out;
    }

    /* --- partie en cours --- */
    const died = pg ? Object.keys(g.alive).filter(i => pg.alive[i] && !g.alive[i]) : [];
    const leaving = !!pg && pg.step === 'night' && g.step !== 'night';                      // la nuit se termine
    const newNight = g.step === 'night' && (!pg || pg.step !== 'night' || pg.night !== g.night);
    const ctxOf = x => ({ night: x.night, roles: S.roles || {}, dead: deadCounts(x) });

    // (a) fin de la nuit : les derniers rôles se rendorment
    //  - mode rythmé (serveur) : le dernier rôle vient d'agir, la nuit reste ouverte (dawnWait) le temps que le Narrateur finisse : il rend les derniers rôles au sommeil MAINTENANT, le jour se lèvera après un vrai silence
    //  - mode classique : la nuit et le jour arrivent dans le même état (plan sur l'état précédent)
    const dawnWaitNow = g.step === 'night' && !!g.dawnWait && !(pg && pg.dawnWait), dawnWasWaiting = !!(pg && pg.dawnWait);
    if (dawnWaitNow) { out.push(...plan(pg ? pg.awake : null, null, ctxOf(g))); if (out.length) out[out.length - 1].pause = 600; }
    if (leaving && !dawnWasWaiting) { out.push(...plan(pg.awake, null, ctxOf(pg))); if (out.length) out[out.length - 1].pause = 1800; }   // silence avant le lever du soleil : le dernier rôle finit, PUIS le jour se lève

    // (b) les morts — précédées des lignes du journal qui les expliquent (règles `pre`), suivies des autres (silence, Corbeau, ours…)
    const rules = newLines(pg ? pg.log : [], g.log || []).map(ruleMatch).filter(Boolean);
    rules.filter(x => x.pre).forEach(x => say(x.text, { kind: 'log', maxAge: 40000 }));
    if (leaving) {
      say('Le soleil se lève sur Thiercelieux. Le village se réveille…', { kind: 'dawn', pause: 600, ...KEEP });
      if (!died.length) say('Cette nuit, personne n\'est mort. Les loups ont-ils eu pitié ?', { kind: 'death', ...KEEP });
      else {
        if (died.length > 1) say(`Cette nuit, le village pleure ${died.length} morts.`, { kind: 'death', ...KEEP });
        died.forEach(i => say(deathText(S, g, roles, i, 'night'), { kind: 'death', pause: 700, ...KEEP }));
      }
    } else died.forEach(i => say(deathText(S, g, roles, i, 'day'), { kind: 'death', pause: 700, ...KEEP }));

    // (e) lignes marquantes du journal public (après les morts)
    rules.filter(x => !x.pre).forEach(x => say(x.text, { kind: 'log', maxAge: 40000 }));

    // (c)(d) la nuit : introduction puis réveils
    if (newNight) say(INTRO(g.night), { kind: 'night', pause: 700, maxAge: 40000 });
    if (g.step === 'night') {
      const pa = newNight ? null : (pg ? pg.awake : null);
      if (g.awake && g.awake !== pa) out.push(...plan(pa, g.awake, ctxOf(g)));
    }

    // (f) événements d'étape
    const st = g.step, pst = pg && pg.step, name = id => nm(S, id);
    const STEP = { maxAge: 40000, kind: 'step' };
    if (st === 'hunter' && pst !== 'hunter') say('Le Chasseur s\'effondre… mais il lui reste une dernière balle. Qui emportera-t-il avec lui ?', STEP);
    if (st === 'succ' && pst !== 'succ') say('Le Chef est tombé. Il doit désigner son successeur avant de s\'éteindre.', STEP);
    if (st === 'bouc' && pst !== 'bouc') say('Le Bouc Émissaire paie pour tous. Il désigne ceux qui pourront voter demain.', STEP);
    if (st === 'servante' && pst !== 'servante') say('Le village retient son souffle…', STEP);
    if (st === 'tiebreak' && pst !== 'tiebreak') say('Égalité persistante ! Le Chef doit trancher.', STEP);
    if (st === 'talk' && pst !== 'talk') say(`Le village se rassemble pour débattre.${S.chief ? ` Le Chef ${name(S.chief)} dirige les débats : il donne la parole, puis lance le vote.` : ''}`, STEP);
    if (st === 'defense' && g.def) {
      const d = g.def, entering = pst !== 'defense', changed = !entering && pg.def && pg.def.cur !== d.cur, cur = d.cur ? name(d.cur) : null;
      if (entering) {
        const tied = d.tied || [], fresh = d.fresh || [];
        if (tied.length > 1) say(fresh.length === tied.length
          ? `Égalité parfaite entre ${list(tied.map(name))} ! Chacun va plaider sa cause, tour à tour.`
          : `Égalité entre ${list(tied.map(name))} ! Seuls ceux qui ne se sont pas encore défendus prennent la parole.`, { kind: 'defense', ...KEEP });
        if (cur) say(tied.length > 1 ? `${cur}, tu commences. Défends-toi !` : `${cur}, tu es le plus accusé du village. Défends-toi !`, { kind: 'defense', ...KEEP });
      } else if (changed && cur) say(`${cur}, à ton tour de te défendre.`, { kind: 'defense', ...KEEP });
    }
    if (st === 'dayvote' && (pst !== 'dayvote' || pg.vround !== g.vround || !!g.second !== !!pg.second)) {
      if (g.rv) say(`Vote verrouillé : seuls ${list(g.rv.map(name))} peuvent être désignés.`, { kind: 'vote', ...KEEP });
      else if (g.vround > 0) say('Revote ! Cette fois, n\'importe quel joueur peut être désigné.', { kind: 'vote', ...KEEP });
      else if (g.second) say('Second vote, exigé par le Juge Bègue ! Désignez un nouveau coupable.', { kind: 'vote', ...KEEP });
      else say('L\'heure du vote a sonné. Qui doit être éliminé ?', { kind: 'vote', ...KEEP });
    }

    // (g) fin de partie
    if (st === 'end' && pst !== 'end') {
      say(END[g.winner] || 'La partie est terminée.', { kind: 'end', pause: 800, ...KEEP });
      say('Merci d\'avoir joué, et à la prochaine pleine lune !', { kind: 'end', ...KEEP });
    }
    return out;
  };

  /* ---------- Choix de la voix française (pur, testable) ---------- */
  N.pickVoice = function (voices) {
    let best = null, bs = 0;
    for (const v of voices || []) {
      if (!/^fr/i.test(v.lang || '')) continue;
      const n = v.name || '';
      let s = 10;
      if (/^fr[-_]fr$/i.test(v.lang)) s += 20;
      if (/natural|neural|online|premium|enhanced/i.test(n)) s += 40;
      if (/google/i.test(n)) s += 30;
      if (/henri|remy|rémy|paul|claude|thomas|antoine|daniel|jean|mathieu/i.test(n)) s += 12;
      if (/microsoft|apple|siri/i.test(n)) s += 6;
      if (s > bs) { bs = s; best = v; }
    }
    return best;
  };
  // Découpe en phrases courtes (certaines voix en ligne coupent au bout de ~15 s)
  N.splitText = function (t, max = 170) {
    const parts = String(t).match(/[^.!?…]+[.!?…]*\s*/g) || [String(t)], out = [];
    for (let p of parts) {
      p = p.trim(); if (!p) continue;
      while (p.length > max) { let cut = p.lastIndexOf(' ', max); if (cut < 20) cut = max; out.push(p.slice(0, cut).trim()); p = p.slice(cut).trim(); }
      if (p) out.push(p);
    }
    return out;
  };

  /* ================================================================
     PARTIE NAVIGATEUR : voix, file d'attente, sous-titres
     ================================================================ */
  const B = { enabled: true, q: [], busy: false, gen: 0, said: [], spoken: 0, dropped: 0, last: '', voice: null, el: null, hideT: null, inited: false };
  N.said = B.said;
  if (BROWSER) { try { B.enabled = localStorage.getItem('lg_narr') !== '0'; } catch (e) {} }
  Object.defineProperty(N, 'enabled', { get: () => B.enabled });

  const synth = () => (BROWSER && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined') ? window.speechSynthesis : null;
  const voicesNow = () => { try { return synth().getVoices() || []; } catch (e) { return []; } };
  const ensureVoice = () => { if (!B.voice) B.voice = N.pickVoice(voicesNow()); return B.voice; };
  // peut-on parler ? (synthèse présente, et soit les voix ne sont pas encore chargées, soit il y en a une française)
  N.canSpeak = () => !!synth() && (voicesNow().length === 0 || !!ensureVoice());
  const duck = on => { try { root.FX && root.FX.duck && root.FX.duck(on); } catch (e) {} };
  const bar = () => {
    if (!B.el) { B.el = document.createElement('div'); B.el.id = 'narr'; B.el.setAttribute('aria-live', 'polite'); B.el.innerHTML = '<b>🎙️ Le Narrateur</b><span></span>'; document.body.appendChild(B.el); }
    return B.el;
  };
  const show = t => { const e = bar(); e.lastChild.textContent = t; e.classList.add('on'); clearTimeout(B.hideT); };
  const hide = (ms = 1800) => { clearTimeout(B.hideT); B.hideT = setTimeout(() => { if (B.el && !B.busy && !B.q.length) B.el.classList.remove('on'); }, ms); };

  function say(text, done) {
    let fin = false, guard;
    const end = () => { if (fin) return; fin = true; clearTimeout(guard); done(); };
    const est = 900 + text.length * 75;
    if (!B.enabled || !N.canSpeak()) { guard = setTimeout(end, Math.min(est, 4200)); return; }     // pas de voix : sous-titres seuls
    guard = setTimeout(() => { try { synth().cancel(); } catch (e) {} end(); }, est * 2.4 + 2500);  // garde-fou : certains navigateurs n'envoient jamais « onend »
    try {
      const u = new SpeechSynthesisUtterance(text), v = ensureVoice();
      u.lang = 'fr-FR'; if (v) { u.voice = v; u.lang = v.lang || 'fr-FR'; }
      u.rate = 1.0; u.pitch = 0.82; u.volume = 1; u.onend = end; u.onerror = end;
      synth().speak(u);
    } catch (e) { end(); }
  }
  function pump() {
    if (B.busy) return;
    let it = B.q.shift();
    while (it && it.maxAge && Date.now() - it.t > it.maxAge) { B.dropped++; it = B.q.shift(); }      // trop vieux : le jeu a avancé
    if (!it) { duck(false); hide(); return; }
    const gen = B.gen, chunks = N.splitText(it.text); let i = 0;
    B.busy = true; B.spoken++; B.last = it.text; show(it.text); duck(true);
    if (it.kind === 'dawn') { try { root.FX && root.FX.dawnStart && root.FX.dawnStart(); } catch (e) {} }     // le soleil ne se lève qu'au moment où le Narrateur l'annonce, après le dernier rôle
    const next = () => {
      if (gen !== B.gen) return;
      if (i >= chunks.length) { B.busy = false; setTimeout(pump, it.pause); return; }
      say(chunks[i++], next);
    };
    next();
  }
  N.init = function () {
    if (!BROWSER || B.inited) return; B.inited = true;
    try { const s = synth(); if (s) { s.getVoices(); s.onvoiceschanged = () => { B.voice = null; }; } } catch (e) {}
  };
  N.stop = function () {
    B.gen++; B.q.length = 0; B.busy = false;
    try { const s = synth(); s && s.cancel(); } catch (e) {}
    if (BROWSER) { duck(false); if (B.el) B.el.classList.remove('on'); }
  };
  N.toggle = function () {
    B.enabled = !B.enabled; try { localStorage.setItem('lg_narr', B.enabled ? '1' : '0'); } catch (e) {}
    if (!B.enabled) N.stop(); return B.enabled;
  };
  N.onState = function (prev, S, me, roles) {
    if (!B.enabled) return;
    const items = N.script(prev, S, roles); if (!items.length) return;
    const now = Date.now();
    // Nouvelle nuit : on jette ce qui reste de la journée (débat, vote, défense) pour que la voix ne soit pas en retard sur les rôles de la nuit
    if (items.some(it => it.kind === 'night')) { const keep = B.q.filter(x => !x.maxAge || !['log', 'step', 'vote', 'defense', 'ghost', 'sleep', 'wake'].includes(x.kind)); B.dropped += B.q.length - keep.length; B.q.length = 0; B.q.push(...keep); }
    items.forEach(it => { it.t = now; B.q.push(it); B.said.push(it.text); });
    if (B.said.length > 600) B.said.splice(0, 200);
    while (B.q.length > 14) { const k = B.q.findIndex(x => x.maxAge); if (k < 0) break; B.q.splice(k, 1); B.dropped++; }
    pump();
  };
  N.idle = () => !B.enabled || (!B.busy && B.q.length === 0);       // le Narrateur a fini de parler (ou il est coupé)
  N.busy = () => B.enabled && (B.busy || B.q.length > 0);           // il parle, ou il a encore des phrases à dire : le serveur en est averti (rythme de la nuit)
  N.stats = () => ({ enabled: B.enabled, said: B.said.length, spoken: B.spoken, dropped: B.dropped, queue: B.q.length, tts: BROWSER ? N.canSpeak() : false, voice: B.voice ? B.voice.name : null, last: B.last });

  if (typeof module === 'object' && module.exports) module.exports = N;
  else root.NARR = N;
})(typeof window !== 'undefined' ? window : this);
