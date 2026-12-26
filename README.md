<img src="assets/icon.svg" width="64" height="64" alt="">

# Orion

A space simulator that runs in the browser and on the desktop. You fly from a
hangar to another planet, land on it, get out and walk, without a loading screen
on the way. Then you pick another star of the real Milky Way and go there.

![Main menu](docs/images/menu.jpg)

|                                         |                                        |
| --------------------------------------- | -------------------------------------- |
| ![Landing pad](docs/images/landing.jpg) | ![Mining](docs/images/mining.jpg)      |
| ![Jump](docs/images/jump.jpg)           | ![Galaxy map](docs/images/galaxy.jpg)  |
| ![Lava world](docs/images/lava.jpg)     | ![Boost](docs/images/boost.jpg)        |
| ![Dogfight](docs/images/dogfight.jpg)   | ![Traffic](docs/images/traffic.jpg)    |
| ![Canyon run](docs/images/canyon.jpg)   | ![Cave run](docs/images/cave.jpg)      |
| ![Wingmen](docs/images/wing.jpg)        | ![Patrol stop](docs/images/patrol.jpg) |

## What is in it

- **The galaxy.** Real stars from the HYG catalogue and confirmed planets from
  the NASA Exoplanet Archive. Everything further out is generated from a density
  model of the disc, bulge and arms, and is the same for every player.
- **The Solar System.** Planets are on their real orbits for today's date.
  Earth, the Moon and Mars use measured elevation.
- **Three ships** with walkable interiors: Mintaka (scout), Alnitak (fighter)
  and Alnilam (hauler). A suited pilot flies them, and deck crews work the pads.
- **Missions** from the main menu, on borrowed ships: a dogfight in the rings of
  Saturn, a canyon run, a cave run, a ring run low over the Moon, and a mining
  shift against the clock.
- **Canyon and cave runs** on Mars, Earth, the Moon, Enceladus and Europa, and on
  some worlds of other stars. Your best run in each ship comes back as a ghost.
- **Wingmen** for hire at every port. Two fly with you, take orders and keep a
  share of the bounties. They get better with every kill.
- **Longer jobs** with choices: smuggle crates past a patrol, bring a convoy
  through an ambush, or fetch a flight recorder that somebody else wants.
- **Traffic.** Shuttles and prospectors dock and leave, patrols circle stations,
  freighters haul, miners work the fields.
- **Signals** on the way: distress calls, wrecks, rich rocks, wanted raiders and
  gate courses. One key folds you straight there.
- **Fast travel** from the map to any world, port or star within reach.
- **Combat** against raiders, with cannons, missiles, decoys, shields and salvage.
- **Mining** by ship laser in asteroid fields, or on foot at outcrops. A scan marks
  the ore, and a tractor beam brings in what breaks off.
- **Trading** between stations and settlements, plus seven kinds of contract.
- **Music** written for the game and rendered by `tools/music`. The main menu is
  a step sequencer that runs in time with it.
- **Sound effects and a ship voice** generated with ElevenLabs.

## Scale

Star positions are real. Inside a system, worlds shrink so that trips take minutes:

| What                             | Scale |
| -------------------------------- | ----- |
| Distances between planets, moons | 1:10  |
| Planets                          | 1:10  |
| Moons                            | 1:6   |
| Stars                            | 1:1   |

Air, clouds and mountains shrink less than the globes under them, so they still look
right from a cockpit. All of it is in `src/galaxy/scale.ts`.

## Run it

Needs Node 26.

```sh
npm install
npm run dev
```

`npm install` also turns on the git hooks in `.githooks`. Every commit is linted,
format-checked, type-checked and tested. `npm run fmt` and `npm run lint:fix` fix
most complaints.

| Command           | Does                                      |
| ----------------- | ----------------------------------------- |
| `npm run dev`     | Dev server                                |
| `npm run build`   | Production build in `dist`                |
| `npm run preview` | Serves the production build               |
| `npm run check`   | Lint, format, types and tests, as CI does |
| `npm run desktop` | Builds the game and opens it in Electron  |

The desktop version needs `npm --prefix desktop install` once.

## Controls

The first flight teaches these. All of them can be changed in Settings. Gamepads
work too, in flight and in the menus; Settings shows the button for each action.

| Key             | In the ship                      | On foot          |
| --------------- | -------------------------------- | ---------------- |
| Mouse           | Steer                            | Look             |
| `W` `S`         | Throttle                         | Walk             |
| `A` `D` `R` `F` | Strafe left, right, up and down  | `A` `D` sidestep |
| `Q` `E`         | Roll                             |                  |
| `Shift`         | Boost                            | Sprint           |
| `Space`         |                                  | Jump, jetpack    |
| `C`             | Cruise drive                     |                  |
| `J`             | Fold or jump to the destination  |                  |
| `L` / `N`       | Automatic landing / landing gear |                  |
| Left mouse      | Fire                             | Mining tool      |
| `G` / `Z`       | Missile / decoy                  |                  |
| `1` / `2`       | Guns or mining laser / scan      |                  |
| `3` / `4`       | Wing: attack / stay close        |                  |
| `1` `2` `3`     | Pick an answer when asked        |                  |
| `U`             | Answer a signal, restart a run   |                  |
| `T` / `H`       | Target ahead / nearest hostile   |                  |
| `F`             | Use, when landed                 | Use              |
| `Y`             | Leave the seat                   |                  |
| `B`             | Cockpit or chase camera          |                  |
| `M` / `Tab`     | Star map / contracts and ship    | Same             |

## Code

| Folder       | Holds                                                              |
| ------------ | ------------------------------------------------------------------ |
| `src/galaxy` | Star catalogue, density model, system generator, real Solar System |
| `src/planet` | Terrain: cube-sphere chunks built in workers                       |
| `src/render` | HDR pipeline, atmosphere, stars, sky                               |
| `src/game`   | Flight, travel, combat, mining, economy, walking, saves            |
| `src/map`    | 3D star map                                                        |
| `src/ui`     | Menus and HUD in React                                             |
| `src/audio`  | Music playback, sound effects and the ship voice                   |
| `art`        | Blender scripts that build every model                             |
| `assets/sfx` | Source takes of every sound, with levels in `manifest.json`        |
| `tools`      | Data, model, music and sound builds, and the screenshot runner     |
| `desktop`    | The Electron shell                                                 |

After changing a sound or its level, run `node tools/build-sfx.mjs`. It needs ffmpeg.

Positions are metres in double precision. Each frame is drawn relative to the
camera with a reversed depth buffer, so a bolt on the hull and a planet across
the system fit in the same picture.

Add `?debug` to the address to get `window.orion` and `window.ui`. `tools/shoot.mjs`
uses them to drive the game and take screenshots.

More detail: [data sources and licences](docs/DATA.md),
[model specification](docs/MODEL_SPEC.md).

## Deployment

Vercel builds every push. `main` goes to production at
[orion.kindaworks.net](https://orion.kindaworks.net).

The Desktop workflow packages Windows, macOS and Linux builds. It runs for tags
that start with `v`, or by hand from the Actions tab. The packages are not signed
yet, so Windows and macOS warn before the first start.

Errors from deployed builds go to Sentry. Players can turn this off in Settings.
To get readable stack traces, set `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and
`SENTRY_PROJECT` in Vercel. The build then uploads source maps and deletes them
from the output.
