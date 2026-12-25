<img src="assets/icon.svg" width="64" height="64" alt="">

# Orion

A space simulator that runs in the browser. The Milky Way is modelled at 1:1
scale. You fly from a hangar to another planet, land on it, get out and walk,
without a loading screen on the way.

![Main menu](docs/images/menu.jpg)

|                                         |                                       |
| --------------------------------------- | ------------------------------------- |
| ![Landing pad](docs/images/landing.jpg) | ![Mining](docs/images/mining.jpg)     |
| ![Jump](docs/images/jump.jpg)           | ![Galaxy map](docs/images/galaxy.jpg) |

## What is in it

- **The galaxy.** Real stars from the HYG catalogue and confirmed planets from
  the NASA Exoplanet Archive. Everything further out is generated from a density
  model of the disc, bulge and arms, and is the same for every player.
- **The Solar System.** Planets are on their real orbits for today's date.
  Earth, the Moon and Mars use measured elevation.
- **Three ships** with walkable interiors: Mintaka (scout), Alnitak (fighter)
  and Alnilam (hauler).
- **Combat** against raiders, with cannons, missiles, shields and salvage.
- **Mining** by ship laser in asteroid fields, or on foot at outcrops.
- **Trading** between stations and settlements, plus four kinds of contract.
- **Music** written for the game and rendered by `tools/music`. The main menu is
  a step sequencer that runs in time with it.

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

## Controls

The first flight teaches these. All of them can be changed in Settings.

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
| `G`             | Missile                          |                  |
| `1`             | Guns or mining laser             |                  |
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
| `src/audio`  | Music playback and synthesised sound effects                       |
| `art`        | Blender scripts that build every model                             |
| `tools`      | Data, model and music builds, and the screenshot runner            |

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

Errors from deployed builds go to Sentry. Players can turn this off in Settings.
To get readable stack traces, set `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and
`SENTRY_PROJECT` in Vercel. The build then uploads source maps and deletes them
from the output.
