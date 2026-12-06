# 🐺 Loup-Garou — online Werewolf with voice chat

A browser game of *Les Loups-Garous de Thiercelieux*: private rooms, **live voice chat** (WebRTC), all **28 roles**,
a full **day/night cycle** with cinematic transitions, a **French narrator** (voice + subtitles), **synthesized music** and sound effects (wolf howl, kill sound, dawn bell…).
No database, no build step, no audio files — one small Node server and static files.

```
npm install
npm start          →  http://localhost:3000
```

Open the page, create a room (4–18 players), share the 4-letter code, and everyone joins from their own browser.
Use `localhost` or HTTPS so the browser allows the microphone.

---

## How a game flows

1. **Lobby** – the host creates a room, players join with the code.
2. **Role selection** – everybody can add/remove roles; the total must equal the number of players
   (+2 if the *Voleur* is in the game, for the two face-down cards). **Hover (or tap) any role card to read what that role does.**
3. **Chief election** – everyone votes for the village Chief. Ties are re-voted among the tied players.
4. **Night 1 → Day → Night 2 → …** until a camp wins.

### Voice chat rules (enforced automatically)
| Moment | Who can talk | Who can hear |
|---|---|---|
| Night – wolves' turn | the wolves | the wolves |
| Night – siblings' turn | Sœurs / Frères | each other |
| Day – debate | the player the Chief gave the floor to | everyone |
| Defense | only the player currently defending | everyone |
| Vote | everyone alive (except the muted player) | everyone |

---

## The 28 roles

**Wolves 🐺** — Loup-Garou · **Loup Noir** (once per game, *mutes* a player) · Loup Ancien · **Infect Père des Loups** (once per game, *infects* the wolves' victim) · Loup Blanc (solo)

**Village 🏘️** — Villageois · Voyante · Sorcière · Chasseur · Cupidon · Salvateur · Petite Fille · Ancien · Idiot du Village · Bouc Émissaire · Voleur · Corbeau · Renard · Montreur d'Ours · Sœur ×2 · Frère ×3 · Servante Dévouée · Enfant Sauvage · Comédien · Juge Bègue · Chevalier à l'Épée Rouillée

**Solo ✨** — Loup Blanc · Joueur de Flûte · Ange

Every role's power is shown in-game on your role card and in the tooltip on the role-selection screen.

### Special wolf powers
- **Infect Père des Loups** – once per game, after the wolves choose their victim, he can infect instead of letting them die. The victim survives, **joins the pack, and keeps their own power** (an infected Voyante still sees; the Sorcière no longer sees that victim as attacked). The Salvateur's protection also blocks an infection.
- **Loup Noir** – once per game, at night, he **mutes one player**. That player can neither talk nor defend, and **if they end up among the most-voted they are eliminated immediately** (no defense, no revote). The muted player is announced publicly at dawn and shown as 🤐 on their card.

---

## The village vote: defense & revote rules

1. **First vote** – everybody votes; every vote counts 1 (Chief 1, Ancien 1 – tunable with `CFG.chiefVote` / `CFG.ancienVote` in `engine.js`); the Corbeau's mark adds +2 votes against his target. If the Ancien is eliminated by the vote, the village loses its powers.
2. **One player has the most votes** → he **defends himself**, then there is a **revote where anyone can be voted for**.
3. **Two or more players tie for the most votes** → **each of them defends** (one at a time, only the current defender may talk), then there is a **revote where anyone can be voted for**.
4. **A player who has already defended that day never defends again:**
   - if he is alone at the top of a revote → **eliminated immediately, no defense**;
   - if he ties with new players → **only the new ones defend**; he stays in the running without defending.
5. **Still tied and everyone tied already defended** → the **Bouc Émissaire** dies for them; otherwise the **Chief** breaks the tie; otherwise nobody dies.
6. A **muted** player (Loup Noir) at the top is eliminated directly, as described above.
7. Memory of who defended resets every day.

> **Optional stricter mode:** set `CFG.lockVote = true` in `engine.js` (exported as `E.CFG`) and after a tie the revote is
> **locked** — only the tied players can be voted for. Off by default.

The Chief can skip a defense that drags on (⏭️ button). Idiot du Village, Loup Ancien, Servante Dévouée, Juge Bègue (second vote) and the Bouc Émissaire's "who may vote tomorrow" all work inside this flow.

---

## Atmosphere

Everything is generated live with the Web Audio API (`public/fx.js`) — no files to download.

- **Music** adapts to the moment: dark ambient (lobby) → *night* (drone, heartbeat, sparse minor-key plucks, wind) → *day* → **tension** (pulsing bass, risers) for defenses and votes → **victory** fanfare or **defeat** dirge.
- **Sound effects** – pack of wolves **howling** when the wolves wake, a **kill sound** (claw slash + thump + dying cry), dawn **church bell**, gong, vote click, suspense sting.
- **Transitions** (full-screen, non-blocking):
  - **Night 1** – starry sky, moon rising slowly, a wolf silhouette howls, "La première nuit".
  - **Night 2+** – **blood-red moon**, "Les loups ont goûté au sang…".
  - **Dawn** – sunrise with rotating rays, then the **kill splash** (claws, blood, screen shake) naming who died.
  - **Defense**, **Revote** / **Locked vote** and **end-of-game** banners.
- The 🔊 button in the header toggles all sound (remembered between sessions).

Tweak the feel in `public/fx.js` (`MODES` for music, `FX.howl` / `FX.kill` for effects) and `public/fx.css` (cinematics).

---

## 🔥 The campfire scene (everyone sits in a circle)

Once the room is full, the player list is no longer a grid of cards: **all the players sit in a circle around a campfire, in the woods**, and **you are always seated at the bottom, right in front of the fire**. The scene (`public/camp.js` + `public/camp.css`, pure SVG/CSS, no image files) stays on screen for the whole game: role selection, chief election, night, day, defense, revote and end of game.

- Pine forest, stars and a moon behind the circle; a flickering fire with sparks and a warm glow on the ground.
- Each player is a small character (clothes, skin and hair colour derived from the name) seated on an ellipse; the ones at the back are a bit smaller to give depth.
- 👑 crown on the Chief, ☠️ + revealed role under a dead player (greyed out), 🤐 / 🤡 status labels, ✔ once someone has voted.
- The player who is speaking lights up and bobs (driven by the voice detection).
- Every action that used to pick a card (votes, wolves target, Cupidon, Voyante, Sorciere, Bouc...) is done by **clicking a character**; players who cannot be chosen are dimmed.
- At night the whole scene darkens. On phones it switches to a taller layout. `prefers-reduced-motion` stops the animations.
- The waiting room (lobby) still uses the simple player cards.
- Technical note: the scene root class is `.fcamp` (not `.camp`, which is the VILLAGE / LOUPS / SOLITAIRES heading on the role-selection screen).

---

## 🎙️ The Narrator — the voice of the game (in French)

A game master reads the story out loud **in French**, like a real Loup-Garou host. It uses the speech synthesis built into the browser (the best French voice found is picked: natural / online voices first), prints every sentence as **subtitles** at the bottom of the screen, and **lowers the music** while it speaks. The **📖 Narrateur** button in the header turns it on or off (remembered between sessions). If no French voice is installed it falls back to subtitles only.

- **Night** — « La première nuit tombe sur Thiercelieux… », then it wakes up and puts back to sleep every role in the engine order: Voleur, Cupidon, Sœurs/Frères, Enfant Sauvage, Comédien, Salvateur, Voyante, Loups-Garous, Sorcière, Corbeau, Renard, Joueur de Flûte.
- **No information leak** — like a real host, it also wakes roles whose player is dead or has no power left (unless that role is publicly dead), so silence never gives anything away. It only reads the **public** game state, never private data.
- **Dawn & deaths** — sunrise, who died and how (devoured by the wolves, voted out, hunter bullet, broken heart…), with the role revealed.
- **Day** — debate, vote, defense, revote, locked vote, second vote (Juge Bègue), tie-break, Chief election, and the Chasseur / successor / Bouc Émissaire moments.
- **End** — a closing line for each of the 7 outcomes (village, wolves, lovers, Loup Blanc, Joueur de Flûte, Ange, no winner).

Tip: on Windows / Edge install the free *Microsoft Henri / Denise Online (Natural)* French voices; Chrome already ships *Google français*. Every player hears the narrator on their own device. The texts live in `public/narrator.js` (`WAKE`, `SLEEP`, `END`, `RULES`, `INTRO`) and are easy to rewrite.

---

## Project layout

```
engine.js            pure game engine (no network) — every rule lives here
server.js            HTTP + WebSocket server, rooms, relays WebRTC signaling
public/
  index.html         page shell
  app.js             UI, WebRTC voice mesh, voice rules, role tooltips
  fx.js              music, sound effects, cinematics (Web Audio)
  narrator.js        the Narrator: French script + speech synthesis + subtitles
  camp.js            campfire scene: forest, fire, characters seated in a circle (SVG)
  camp.css           campfire styling and animations
  config.js          URL of the WebSocket server (Render) used by the static site
  fx.css             tooltips + cinematics styling
  style.css          base blood theme
  roles.json         the 28 roles (id, name, camp, icon, max)
test_engine.js       83 unit + fuzz tests of the rules (and of the Narrator)
test_narrator.js     29 tests of the French narration (pure script, no leaks, full game)
test_sim.js          headless 7-bot game over real WebSockets
test_ui.js           real Chrome + 5 bots, plays a full game, screenshots
test_live.js        real Chrome + 3 bots on the DEPLOYED site, 4-player games covering the 28 roles
screenshots/         produced by test_ui.js
deploy/render.yaml   Render config for the realtime server
vercel.json         Vercel config for the static frontend
```

## Tests

```
npm test            # engine + narrator + simulation + browser UI
npm run test:engine # 83 tests: every role, every vote rule, 900 fuzzed games + 250 narrated games
npm run test:narrator # 29 tests: French narration of every step, no information leak, whole game told
npm run test:sim    # full game over WebSockets with 7 bots
npm run test:ui     # needs Chrome or Edge installed; plays a whole game in the browser
```

See **WHAT_DONE.md** for the detailed list of what is covered and the latest results.

## Deployment

- **Frontend** - static files of `public/`, hosted on Vercel at https://loup-vert.vercel.app/ (`vercel.json`: no build, `outputDirectory: public`). Pushing to `main` on GitHub redeploys it automatically (about a minute).
- **Realtime server** - `server.js` (HTTP + WebSocket + WebRTC signaling) runs on Render (`deploy/render.yaml`). Its URL is set in `public/config.js` (`window.LOUP_WS`); leave it empty to use the same host as the page (local use).
- The Render free plan goes to sleep: the first connection after a long pause can take up to about a minute.

## Live test (deployed site)

```
node test_live.js                      # every composition, REPS=2 games each
ONLY=1,4 REPS=3 node test_live.js      # only some compositions, more games
SITE=http://localhost:3000 WSURL=ws://localhost:3000 node test_live.js   # same test on a local server
```

A real Chrome (real clicks on the interface) plus 3 bots play **4-player games** on the deployed site. 10 compositions cover the 28 roles. It writes `screenshots/live_*.png` and `screenshots/live_rapport.json` (results and issues found).

## Notes & limits
- Voice is peer-to-peer (mesh) with a public STUN server: great for ~8–12 players; very large rooms may need a TURN/SFU server.
- Narrator voices come from the browser / OS, so their quality depends on the installed French voices.
- Rooms live in memory: restarting the server ends all games.
- The audio is synthesized, so it is deliberately simple/atmospheric rather than studio music.
