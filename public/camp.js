/* Table ronde du village : tous les joueurs sont assis autour d'une grande table, a la lueur des bougies.
   Utilise les variables globales de app.js (S, me, esc, subOf) au moment du rendu. */
const hue = s => { let h = 7; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };

/* Un joueur assis sur le cercle : i = rang, n = nombre de joueurs, mi = rang du joueur local (place devant nous, en bas) */
function seat(p, i, n, mi, cls, act) {
  const th = (90 + (i - mi) * 360 / n) * Math.PI / 180, sn = Math.sin(th), cs = Math.cos(th);
  const x = 50 + 41 * cs, y = 49 + 37 * sn;
  const g = S.g, dead = g && !g.alive[p.id], chief = S.chief === p.id, sc = (.84 + .24 * (sn + 1) / 2).toFixed(3);
  const voted = (S.voted.includes(p.id) && S.phase === 'vote') || (g && g.dv.includes(p.id) && g.step === 'dayvote');
  const sub = subOf(p);
  return `<div class="seat ${cls} ${dead ? 'dead' : ''} ${chief ? 'chief' : ''} ${p.id === me ? 'me' : ''} ${voted ? 'voted' : ''}" data-pid="${p.id}" ${act} style="left:${x.toFixed(2)}%;top:${y.toFixed(2)}%;--sc:${sc};--h:${hue(p.id + p.name) % 360};z-index:${Math.round(y * 10)}">`
    + `<div class="tk"><span class="av">${esc((p.name[0] || '?').toUpperCase())}</span>${chief ? '<img class="crown" src="img/crown.webp" alt="Chef">' : ''}${dead ? '<span class="skull">☠</span>' : ''}</div>`
    + `<b class="nm">${esc(p.name)}${p.id === me ? ' (toi)' : ''}</b>${sub ? `<i>${sub}</i>` : ''}</div>`;
}

/* Scene complete. ps = joueurs cliquables, cls = classe (texte ou fonction p => texte), mk = p => attributs data-act */
function circle(ps, cls, mk) {
  const P = S.players, n = P.length || 1, mi = Math.max(0, P.findIndex(p => p.id === me));
  const night = S.phase === 'game' && S.g && S.g.step === 'night';
  const cl = p => (typeof cls === 'function' ? cls(p) : cls) || '';
  const ids = new Set(ps.map(p => p.id)), dim = ps.some(p => /pick/.test(cl(p)));
  const w = Math.max(7.4, 15.5 - n * .52).toFixed(1);
  return `<div class="fcamp ${night ? 'nt' : ''}" style="--w:${w}%"><img class="tbl" src="img/table.webp" alt=""><div class="glow"></div>`
    + P.map((p, i) => ids.has(p.id) ? seat(p, i, n, mi, cl(p), mk(p)) : seat(p, i, n, mi, dim ? 'off' : '', '')).join('') + '</div>';
}
