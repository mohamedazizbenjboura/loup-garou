/* Scene du feu de camp : tous les joueurs assis en cercle autour d'un feu, dans les bois.
   Utilise les variables globales de app.js (S, me, esc, subOf) au moment du rendu. */
const hue = s => { let h = 7; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };

const FOREST = (() => {
  let r = 11; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647, f = n => n.toFixed(1);
  const pine = (x, base, h, col) => {
    const w = h * .4; let s = '';
    for (let k = 0; k < 4; k++) { const yb = base - h * (.16 + k * .19), hh = h * .34, ww = w * (1 - k * .2); s += `<polygon points="${f(x - ww)},${f(yb)} ${f(x + ww)},${f(yb)} ${f(x)},${f(yb - hh)}"/>`; }
    return `<g fill="${col}"><rect x="${f(x - h * .03)}" y="${f(base - h * .2)}" width="${f(h * .06)}" height="${f(h * .2)}"/>${s}</g>`;
  };
  let svg = `<svg class="forest" viewBox="0 0 1000 620" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs><linearGradient id="skyg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#050b1c"/><stop offset=".55" stop-color="#14302f"/><stop offset="1" stop-color="#1c3b30"/></linearGradient>
  <linearGradient id="gndg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#12281b"/><stop offset="1" stop-color="#050d08"/></linearGradient>
  <radialGradient id="moong"><stop offset="0" stop-color="#fff6d6" stop-opacity=".9"/><stop offset=".35" stop-color="#cfe0ff" stop-opacity=".25"/><stop offset="1" stop-color="#cfe0ff" stop-opacity="0"/></radialGradient></defs>
  <rect width="1000" height="620" fill="url(#skyg)"/>`;
  for (let i = 0; i < 46; i++) svg += `<circle cx="${f(rnd() * 1000)}" cy="${f(rnd() * 210)}" r="${f(.5 + rnd() * 1.1)}" fill="#fff" opacity="${f(.25 + rnd() * .6)}"/>`;
  svg += `<circle cx="790" cy="72" r="70" fill="url(#moong)"/><circle cx="790" cy="72" r="24" fill="#f4efd8"/><circle cx="798" cy="66" r="24" fill="#14302f" opacity=".12"/>`;
  svg += `<rect y="262" width="1000" height="358" fill="url(#gndg)"/>`;
  for (let i = 0; i < 26; i++) svg += pine(i * 40 + rnd() * 30 - 10, 268 + rnd() * 16, 150 + rnd() * 70, '#0d2420');
  for (let i = 0; i < 17; i++) svg += pine(i * 62 + rnd() * 40 - 20, 308 + rnd() * 20, 220 + rnd() * 90, '#071a14');
  [[14, 640, 560], [92, 650, 470], [-30, 700, 640], [905, 650, 480], [986, 640, 580], [1040, 700, 650]].forEach(t => svg += pine(t[0], t[1], t[2], '#02090a'));
  return svg + '</svg>';
})();

const FIRE = `<svg viewBox="0 0 100 130" aria-hidden="true">
  <ellipse cx="50" cy="114" rx="46" ry="12" fill="#150c06"/>
  ${[0, 1, 2, 3, 4, 5, 6, 7, 8].map(i => { const a = i / 9 * Math.PI * 2; return `<ellipse cx="${(50 + Math.cos(a) * 41).toFixed(1)}" cy="${(114 + Math.sin(a) * 9.5).toFixed(1)}" rx="7" ry="4.6" fill="${i % 2 ? '#5b5650' : '#77716a'}"/>`; }).join('')}
  <rect x="20" y="104" width="60" height="9" rx="4" transform="rotate(-13 50 108)" fill="#3a2212"/>
  <rect x="20" y="104" width="60" height="9" rx="4" transform="rotate(13 50 108)" fill="#2c190d"/>
  <path class="fl f1" d="M50 110 C24 102 26 72 41 50 C44 64 52 62 50 38 C70 62 78 90 50 110Z" fill="#ff5a14"/>
  <path class="fl f2" d="M50 110 C33 102 35 82 46 66 C48 76 54 74 52 56 C65 74 69 96 50 110Z" fill="#ff9b1e"/>
  <path class="fl f3" d="M50 110 C42 104 43 92 49 82 C50 88 54 87 54 80 C60 90 60 102 50 110Z" fill="#ffe27a"/>
</svg>
<i class="sp" style="--dx:-14px;animation-delay:0s"></i><i class="sp" style="--dx:10px;animation-delay:.7s"></i><i class="sp" style="--dx:22px;animation-delay:1.3s"></i><i class="sp" style="--dx:-24px;animation-delay:1.9s"></i><i class="sp" style="--dx:4px;animation-delay:2.4s"></i>`;

const charSvg = (p, dead, chief) => {
  const h = hue(p.id + p.name) % 360, sk = ['#f1c9a5', '#d9a47a', '#b97c52', '#8a5a38', '#f6d7bd'][hue(p.name) % 5], hair = ['#1a1210', '#4a2a14', '#c9a24a', '#7a3a1a', '#2a2a30'][hue(p.id) % 5];
  const face = dead
    ? '<path d="M22 23l6 6m0-6l-6 6M32 23l6 6m0-6l-6 6" stroke="#2a1410" stroke-width="1.6" stroke-linecap="round"/>'
    : '<circle cx="25" cy="26" r="1.7" fill="#1a0a08"/><circle cx="35" cy="26" r="1.7" fill="#1a0a08"/><path d="M26 32 Q30 34.5 34 32" stroke="#6b2a22" stroke-width="1.3" fill="none" stroke-linecap="round"/>';
  return `<svg class="ch" viewBox="0 0 60 84" aria-hidden="true">
  <ellipse cx="30" cy="79" rx="27" ry="6" fill="hsl(${h},35%,17%)"/>
  <path d="M9 78 C5 54 14 38 30 38 C46 38 55 54 51 78 Z" fill="hsl(${h},46%,33%)"/>
  <path d="M17 63 Q30 72 43 63" stroke="hsl(${h},46%,22%)" stroke-width="2.2" fill="none"/>
  <circle cx="30" cy="24" r="13" fill="${sk}"/>
  <path d="M17 24 C15 7 45 7 43 24 C40 16 20 16 17 24Z" fill="${hair}"/>
  ${face}
  ${chief ? '<path d="M19 11 L23 3 L27 9 L30 1 L33 9 L37 3 L41 11Z" fill="#e0b25a" stroke="#8a6420" stroke-width=".8"/>' : ''}</svg>`;
};

/* Un joueur assis sur le cercle : i = rang, n = nombre de joueurs, mi = rang du joueur local (placé devant nous, en bas) */
function seat(p, i, n, mi, cls, act) {
  const th = (90 + (i - mi) * 360 / n) * Math.PI / 180, sn = Math.sin(th), x = 50 + 41 * Math.cos(th), y = 57 + 33 * sn;
  const g = S.g, dead = g && !g.alive[p.id], sc = (.8 + .3 * (sn + 1) / 2).toFixed(3);
  const voted = (S.voted.includes(p.id) && S.phase === 'vote') || (g && g.dv.includes(p.id) && g.step === 'dayvote');
  return `<div class="seat ${cls} ${dead ? 'dead' : ''} ${S.chief === p.id ? 'chief' : ''} ${p.id === me ? 'me' : ''} ${voted ? 'voted' : ''}" data-pid="${p.id}" ${act} style="left:${x.toFixed(2)}%;top:${y.toFixed(2)}%;--sc:${sc};z-index:${Math.round(y * 10)}">${charSvg(p, dead, S.chief === p.id)}<b class="nm">${esc(p.name)}${p.id === me ? ' (toi)' : ''}</b><i>${subOf(p)}</i></div>`;
}

/* Scene complete. ps = joueurs cliquables, cls = classe (texte ou fonction p => texte), mk = p => attributs data-act */
function circle(ps, cls, mk) {
  const P = S.players, n = P.length || 1, mi = Math.max(0, P.findIndex(p => p.id === me));
  const night = S.phase === 'game' && S.g && S.g.step === 'night';
  const cl = p => (typeof cls === 'function' ? cls(p) : cls) || '';
  const ids = new Set(ps.map(p => p.id)), dim = ps.some(p => /pick/.test(cl(p)));
  const w = Math.max(6.2, 14 - n * .5).toFixed(1);
  return `<div class="fcamp ${night ? 'nt' : ''}" style="--w:${w}%">${FOREST}<div class="clear"></div><div class="fire">${FIRE}</div>`
    + P.map((p, i) => ids.has(p.id) ? seat(p, i, n, mi, cl(p), mk(p)) : seat(p, i, n, mi, dim ? 'off' : '', '')).join('') + '</div>';
}
