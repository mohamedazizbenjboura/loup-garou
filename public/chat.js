/* =====================================================================
   DÉBAT DU VILLAGE — chat écrit du jour (humains + robots)
   - Visible seulement pendant le débat / le vote / la défense.
   - 🎤 : transcrit TA voix en texte (Chrome / Edge) pour que les robots
         puissent réagir à ce que tu dis. Désactivé par défaut. Le navigateur
         envoie l'audio à son service de reconnaissance vocale (Google pour Chrome).
   - 🔈 : lit à voix haute les messages des robots (désactivé par défaut,
         à utiliser au casque pour éviter l'écho dans le micro).
   ===================================================================== */
(function () {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const CHAT = window.CHAT = { stt: false, tts: false, min: window.innerWidth < 1700 };   // chat réduit par défaut sur les écrans où il recouvrirait le panneau de jeu (on l'ouvre d'un clic sur ▴)
  try { CHAT.tts = localStorage.getItem('loup_tts') !== '0'; } catch (e) { CHAT.tts = true; }     // voix des robots ACTIVE par défaut (ils ne parlent que lorsqu'ils ont la parole)
  let box, logEl, form, input, btnStt, btnTts, btnMin, st = null, lastKey = '', lastSpoken = 0, rec = null, botTalking = 0, lastSpeaker = null;

  // Le chat écrit est ouvert à tout moment de la partie (nuit, jour, défense, vote, fin) pour tous les vivants non muets
  const showNow = () => !!(st && st.S.phase === 'game' && st.S.g);
  const canWrite = () => {
    if (!showNow()) return false;
    const { PV } = st;
    return !!(PV && PV.alive && !PV.muted);
  };
  const canVoice = () => {                                           // on ne transcrit que quand ta voix est réellement « ouverte » aux autres
    if (!canWrite() || (typeof muted !== 'undefined' && muted)) return false;
    const { S, me } = st;
    return S.speaker === me;                                         // micro ouvert = c'est ton tour de parole (le Chef t'a donné la parole)
  };

  function build() {
    if (box) return;
    box = document.createElement('div'); box.id = 'chatbox'; box.style.display = 'none';
    box.innerHTML = '<div class="chh"><b>💬 Discussion du village</b><span class="chb">' +
      (SR ? '<button type="button" data-c="stt" title="Transcrire ma voix en texte pour que les robots m\'entendent">🎤</button>' : '') +
      '<button type="button" data-c="tts" title="Lire les robots à voix haute">🔈</button>' +
      '<button type="button" data-c="min" title="Réduire / agrandir">▾</button></span></div>' +
      '<div class="chl" aria-live="polite"></div>' +
      '<form class="chf" autocomplete="off"><input maxlength="220" placeholder="Parle au village… (cite un joueur pour qu\'il te réponde)"><button type="submit">➤</button></form>';
    document.body.appendChild(box);
    logEl = box.querySelector('.chl'); form = box.querySelector('form'); input = box.querySelector('input');
    btnStt = box.querySelector('[data-c="stt"]'); btnTts = box.querySelector('[data-c="tts"]'); btnMin = box.querySelector('[data-c="min"]');
    form.addEventListener('submit', e => {
      e.preventDefault(); const t = input.value.trim();
      if (t && st && canWrite()) { st.tx({ t: 'say', text: t }); input.value = ''; }
    });
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-c]'); if (!b) return;
      if (b.dataset.c === 'stt') toggleStt();
      else if (b.dataset.c === 'tts') { CHAT.tts = !CHAT.tts; try { localStorage.setItem('loup_tts', CHAT.tts ? '1' : '0'); } catch (x) {} if (!CHAT.tts) stopSpeech(); paint(); }
      else if (b.dataset.c === 'min') { CHAT.min = !CHAT.min; paint(); }
    });
  }

  function paint() {
    if (!box) return;
    box.classList.toggle('min', CHAT.min);
    if (btnStt) btnStt.classList.toggle('on', CHAT.stt);
    btnTts.classList.toggle('on', CHAT.tts);
    btnMin.textContent = CHAT.min ? '▴' : '▾';
    const w = canWrite();
    input.disabled = !w;
    const g = st && st.S.g;
    input.placeholder = w ? 'Écris au village… (cite un joueur pour qu\'il te réponde)'
      : (st && st.PV && !st.PV.alive ? 'Tu es mort : tu observes en silence.'
        : (st && st.PV && st.PV.muted ? 'Le Loup Noir t\'a réduit au silence.' : 'Tu ne peux pas écrire maintenant.'));
  }

  function renderLog() {
    const { S, me } = st, g = S.g;
    const msgs = (S.chat || []);
    const key = msgs.length ? msgs[msgs.length - 1].i + ':' + msgs.length : '0';
    if (key === lastKey) return; lastKey = key;
    const stick = logEl.scrollTop + logEl.clientHeight >= logEl.scrollHeight - 30;
    logEl.textContent = '';
    if (!msgs.length) { const d = document.createElement('div'); d.className = 'cm0'; d.textContent = 'Le chat est ouvert à tout moment : accusez, défendez-vous, interrogez les autres…'; logEl.appendChild(d); }
    let lastN = null;
    for (const m of msgs) {
      if (m.n !== lastN) { lastN = m.n; const s = document.createElement('div'); s.className = 'cm0'; s.textContent = '— Nuit ' + m.n + ' —'; logEl.appendChild(s); }
      const d = document.createElement('div'); d.className = 'cm' + (m.id === me ? ' me' : '') + (m.bot ? ' bot' : '');
      const n = document.createElement('b'); n.textContent = (m.bot ? '🤖 ' : '') + m.name + ' '; d.appendChild(n);
      d.appendChild(document.createTextNode(m.text)); logEl.appendChild(d);
    }
    if (stick || true) logEl.scrollTop = logEl.scrollHeight;
  }

  /* ---- lecture à voix haute des robots ---- */
  function stopSpeech() { if (!botTalking) return; botTalking = 0; try { window.speechSynthesis && speechSynthesis.cancel(); } catch (e) {} }   // ne coupe le Narrateur que si un robot parlait
  function speakNew() {
    const msgs = (st.S.chat || []);
    const sp = st.S.speaker;
    if (lastSpeaker && lastSpeaker !== sp && botTalking) {            // la parole a changé (le Chef a coupé / passé) : le robot se tait aussitôt
      const prev = (st.S.players || []).find(p => p.id === lastSpeaker);
      if (prev && prev.bot) stopSpeech();
    }
    lastSpeaker = sp;
    if (!msgs.length) { lastSpoken = 0; speakNew.p = true; return; }
    if (!speakNew.p) { speakNew.p = true; lastSpoken = msgs[msgs.length - 1].i; return; }      // premier état reçu (ou reconnexion) : on ne relit pas l'historique
    if (msgs[msgs.length - 1].i < lastSpoken) lastSpoken = 0;                                  // nouvelle partie : la numérotation des messages repart de 1
    const fresh = msgs.filter(m => m.i > lastSpoken);
    lastSpoken = msgs[msgs.length - 1].i;
    if (!CHAT.tts || !window.speechSynthesis) return;
    for (const m of fresh) {
      if (!m.bot || !m.v) continue;                                    // seuls les messages dits « à voix haute » (robot qui a la parole) sont lus
      try {
        const u = new SpeechSynthesisUtterance(m.text); u.lang = 'fr-FR';
        let h = 0; for (const c of m.name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
        u.pitch = 0.8 + (h % 7) * 0.09; u.rate = 1.02 + ((h >> 3) % 4) * 0.04;
        const v = speechSynthesis.getVoices().filter(x => /^fr/i.test(x.lang));
        if (v.length) u.voice = v[h % v.length];
        botTalking++; u.onend = u.onerror = () => { botTalking = Math.max(0, botTalking - 1); };
        speechSynthesis.speak(u);
      } catch (e) {}
    }
  }

  /* ---- transcription de ta voix ---- */
  function toggleStt() {
    if (!SR) return;
    if (CHAT.stt) { CHAT.stt = false; try { rec && rec.stop(); } catch (e) {} rec = null; paint(); return; }
    try {
      rec = new SR(); rec.lang = 'fr-FR'; rec.continuous = true; rec.interimResults = false;
      rec.onresult = e => {
        for (let i = e.resultIndex; i < e.results.length; i++) {
          if (!e.results[i].isFinal) continue;
          const t = (e.results[i][0].transcript || '').trim();
          if (t && st && canVoice()) st.tx({ t: 'say', text: t });
        }
      };
      rec.onend = () => { if (CHAT.stt) { try { rec.start(); } catch (e) {} } };
      rec.onerror = ev => { if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') { CHAT.stt = false; paint(); if (window.toast) toast('Transcription vocale refusée par le navigateur.'); } };
      rec.start(); CHAT.stt = true; paint();
      if (window.toast) toast('🎤 Ta voix est transcrite quand tu as la parole : les robots peuvent te répondre.');
    } catch (e) { CHAT.stt = false; paint(); }
  }

  CHAT.onState = function (S, me, PV, tx) {
    st = { S, me, PV, tx };
    build();
    const show = showNow();
    box.style.display = show ? '' : 'none';
    if (!show) { if (lastKey) { lastKey = ''; } stopSpeech(); return; }
    paint(); renderLog(); speakNew();
  };
})();
