# ShadowCraft

**Build in three dimensions. Solve in two.**

ShadowCraft is a voxel puzzle game for Reddit, built on Devvit. Each puzzle is a small room with two walls. Two lights shine straight at those walls, and every block you place casts a shadow on both. The goal is to build a structure whose two shadows match both target outlines at the same time.

One wall shows width, the other shows depth, and neither tells the whole story. A diagonal row can cast the same shadows as a solid L. A floating block can fill a gap that a tower cannot. Solving means reasoning about the third dimension from two flat views.

## Features

- **Two-wall shadow matching.** Shadows are exact orthographic projections, so a puzzle is solved only when both walls match cell for cell.
- **30 handcrafted levels in six chapters:** Foundations, Parallax, Illusions, Suspension, Constraint and Masterworks. Later chapters add stray blocks to clear, floating structures and block limits.
- **A daily puzzle.** Every UTC day has a new generated structure, the same for every player.
- **An isometric 3D room** with real-time shadows from two directional lights, and a free orbiting camera.
- **Build and erase tools, a layer control** for placing blocks in mid-air, plus **undo, reset and hints.**
- **Stars and par.** Par is the provable minimum number of moves for each puzzle. Matching par earns three stars.
- **Daily leaderboard and streaks,** ranked by fewest moves, then fastest time.
- **Server-side validation.** Every daily and campaign result is re-checked on the server before it is saved to Redis.
- **Automatic daily posts.** A scheduled task publishes one "ShadowCraft #N" post per day.
- **Synthesized sound effects and optional ambient music,** each with its own on/off switch and volume.

## How to play

The left and back walls show amber outlines: the shadows you need to cast. Your current shadow appears on each wall. Cells that match fill in amber, and extra shadow is hatched in red. The panel in the top right shows how much of each wall matches.

| Action | Desktop | Mobile |
| --- | --- | --- |
| Place a block | Click a floor cell, or the face of a block to build onto it | Tap a floor cell or a block face |
| Remove a block | Choose **Erase**, then click a block | Choose **Erase**, then tap a block |
| Switch tool | **B** (build) / **E** (erase) | Tool buttons in the bottom dock |
| Build in mid-air | Raise the layer with **↑** / **↓** | Layer arrows in the dock |
| Rotate the view | Drag, or **←** / **→** | Drag with one finger, or the rotate buttons |
| Reset the view | **V** | Cube button on the right |
| Undo | **Ctrl/Cmd + Z** | Undo button |
| Hint | Bulb button | Bulb button |

A press either acts or rotates the camera, never both: once a press moves more than a few pixels it becomes a camera drag.

**Stars:** three stars at par, two stars within par + max(2, ⌈par/2⌉) moves, one star otherwise. Undo takes a move back.

## Technology

| Area | Used |
| --- | --- |
| Platform | [Devvit Web](https://developers.reddit.com/) (`@devvit/web`, `@devvit/start`, `devvit` CLI) 0.15.7 |
| Rendering | [Three.js](https://threejs.org/) 0.187 (WebGL, PCF shadow maps, orthographic camera) |
| Server | [Hono](https://hono.dev/) 4 on `@hono/node-server`, Devvit Redis, Reddit API |
| Language | TypeScript 6 (strict, project references) |
| Build | Vite 8 with the Devvit Vite plugin |
| Quality | ESLint 10 with typescript-eslint, Prettier |
| Audio | Web Audio API: synthesized effects and a generative ambient score (no audio files) |

## Architecture

```
src/
  client/   Browser code (runs in the Reddit post iframe)
    splash.*     Lightweight feed preview (no Three.js)
    game.*       Expanded view: screens, HUD, input, completion
    scene.ts     Three.js room, lights, wall overlays, picking, orbit camera
    audio.ts     Synthesized sound effects, ambient music and sound settings
    progress.ts  Local campaign progress
    api.ts       Typed fetch helpers
  shared/   Pure TypeScript used by both client and server
    voxel.ts     Projections, evaluation, optimal move planning (par, hints)
    levels.ts    The 30 campaign levels
    daily.ts     UTC date helpers and the deterministic daily generator
    api.ts       Request and response types
  server/   Hono app on Devvit's serverless runtime
    routes/      API, menu, trigger and scheduler endpoints
    core/        Redis persistence and post creation
```

**Client.** The game page renders the room with Three.js. The two wall lights are exactly perpendicular to their walls, so the real shadows match the projections the scoring code computes. Scoring needs no image comparison: a structure's shadow on a wall is just the set of grid cells it covers when viewed along that wall's light.

**Shared logic.** `voxel.ts` evaluates both walls and computes the optimal plan from any state. Layers are independent, so the minimum number of moves can be computed exactly, and that plan drives both par and hints. The daily generator is seeded from the UTC date, so the client and the server produce the same puzzle.

**Server API** (`/api`)

| Endpoint | Purpose |
| --- | --- |
| `GET /api/puzzle` | Today's date, puzzle number, player result and streak. `?start=1` starts the server-side timer. |
| `POST /api/submit` | Verifies a daily solution (both walls match, moves at least par) and records the best result. |
| `GET /api/leaderboard?date=` | Ranked daily results. |
| `GET /api/campaign`, `POST /api/campaign` | Verified campaign progress per player. |

Internal endpoints handle the moderator menu (`/internal/menu/post-create`), the install trigger and the scheduled task (`/internal/scheduler/daily-post`).

**Redis**

| Key | Contents |
| --- | --- |
| `sc:start:{date}:{user}` | Server time when the player opened that day's puzzle |
| `sc:result:{date}:{user}` | The player's best verified daily result |
| `sc:lb:{date}` | Daily leaderboard (sorted set: moves, then time) |
| `sc:streak:{user}` | Current streak, best streak, last played date |
| `sc:campaign:{user}` | Best verified move count per campaign level |
| `sc:daily-post:{date}` | The day's post id, and a lock while it is being created |

A first completion is claimed atomically, so repeat submissions can improve a result but never add streak days or extra leaderboard entries.

**Daily scheduler.** A cron task (`1 0 * * *`, 00:01 UTC) creates the day's post. It is idempotent: retries, concurrent runs and the manual moderator action never create a second post for the same day.

## Development

Requirements: Node.js 24 (see `.nvmrc`) and a Reddit account with [Devvit access](https://developers.reddit.com/).

```bash
npm install          # install dependencies
npm run login        # log the Devvit CLI in to Reddit
npm run dev          # build, upload and start a playtest on your test subreddit
npm run build        # production build (dist/client, dist/server)
npm run test:types   # TypeScript checks
npm run lint         # ESLint over src (fails on any warning)
npm run deploy       # type-check, lint, then upload a new version
npm run launch       # deploy, then submit the app for publishing
npm run prettier     # format the repository
```

`npm run dev` prints the playtest subreddit link. Saving a file rebuilds and reinstalls the app there.

## Credits

- Built with [Devvit](https://developers.reddit.com/) by Reddit. The project started from Reddit's Devvit Three.js starter template (BSD-3-Clause; see `LICENSE`).
- [Three.js](https://threejs.org/) (MIT), including `RoundedBoxGeometry` and `RoomEnvironment` from its examples.
- [Hono](https://hono.dev/) (MIT), [Vite](https://vite.dev/) (MIT), [TypeScript](https://www.typescriptlang.org/) (Apache-2.0), [ESLint](https://eslint.org/) (MIT), [Prettier](https://prettier.io/) (MIT).
- All sound effects and the ambient music are original and synthesized at runtime with the Web Audio API; the music is a slow four-chord generative piece written for ShadowCraft. The ShadowCraft mark and app icon are original SVG artwork made for this project. No third-party audio, image or font files are included; text uses the device's system fonts.

## License

BSD-3-Clause. See [LICENSE](LICENSE).
