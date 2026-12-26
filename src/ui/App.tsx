import { useEffect, useState } from 'react';
import '@fontsource-variable/saira/wdth.css';
import './styles.css';
import type { Game } from '../game/game.ts';
import { desktop } from '../core/desktop.ts';
import { formatCredits } from '../core/math.ts';
import { loadProfile } from '../game/save.ts';
import { Belt, Shell, useClicks } from './bits.tsx';
import { Journal } from './Journal.tsx';
import { MapPanel } from './MapPanel.tsx';
import { Debrief, Missions } from './Missions.tsx';
import { PortPanel } from './Port.tsx';
import { Sequencer } from './Sequencer.tsx';
import { Controls, SettingsPanel } from './Settings.tsx';
import { usePadMenus } from './pad.ts';
import { ui, useUi } from './store.ts';

export function App({ game }: { game: Game | null }) {
  const { screen, panel, error } = useUi();
  useClicks(game);
  usePadMenus(game);
  useEffect(() => {
    if (!game) return;
    const key = (e: KeyboardEvent) => {
      const s = ui.get();
      if (!s.panel || e.repeat) return;
      const typing = (e.target as Element).matches?.('input');
      const binds = game.input.bindings;
      const same =
        !typing &&
        ((s.panel === 'map' && binds.map.includes(e.code)) ||
          (s.panel === 'journal' && binds.journal.includes(e.code)));
      if (e.code === 'Escape' || same) {
        e.preventDefault();
        // The same key press must not reach the game and open the menu again.
        setTimeout(() => game.close(), 0);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [game]);

  if (error)
    return (
      <div className="fault">
        <Belt />
        <h1>Signal lost</h1>
        <p>{error}</p>
        <button type="button" className="big" onClick={() => location.reload()}>
          Reload
        </button>
      </div>
    );
  if (!game || screen === 'boot') return <Loading />;
  const close = () => game.close();
  return (
    <>
      {screen === 'menu' && !panel ? <MainMenu game={game} /> : null}
      {screen === 'dead' ? <Death game={game} /> : null}
      {screen === 'debrief' && !panel ? <Debrief game={game} /> : null}
      {panel === 'missions' ? <Missions game={game} onClose={close} /> : null}
      {panel === 'pause' ? <Pause game={game} /> : null}
      {panel === 'settings' ? <SettingsPanel game={game} onClose={close} /> : null}
      {panel === 'controls' ? (
        <Shell title="Controls" onClose={close}>
          <Controls game={game} />
        </Shell>
      ) : null}
      {panel === 'credits' ? <Credits onClose={close} /> : null}
      {panel === 'journal' ? <Journal game={game} onClose={close} /> : null}
      {panel === 'port' && game.port ? <PortPanel game={game} onClose={close} /> : null}
      {panel === 'map' ? <MapPanel game={game} onClose={close} /> : null}
    </>
  );
}

function Loading() {
  const { progress, status } = useUi();
  return (
    <div className="loading">
      <Wordmark />
      <div className="cells wide" role="progressbar" aria-valuenow={Math.round(progress * 100)}>
        {Array.from({ length: 16 }, (_, i) => (
          <i key={i} className={i < Math.round(progress * 16) ? 'on' : ''} />
        ))}
      </div>
      <p>{status}</p>
    </div>
  );
}

function Wordmark() {
  return (
    <h1 className="wordmark">
      <Belt />
      <span>Orion</span>
    </h1>
  );
}

/** True on phones and tablets, which have no way to fly until a gamepad joins. */
function useTouchOnly(): boolean {
  const [bare, setBare] = useState(false);
  useEffect(() => {
    const check = () =>
      setBare(
        matchMedia('(pointer: coarse)').matches &&
          !matchMedia('(any-pointer: fine)').matches &&
          !navigator.getGamepads?.().some(Boolean),
      );
    check();
    window.addEventListener('gamepadconnected', check);
    window.addEventListener('gamepaddisconnected', check);
    return () => {
      window.removeEventListener('gamepadconnected', check);
      window.removeEventListener('gamepaddisconnected', check);
    };
  }, []);
  return bare;
}

function MainMenu({ game }: { game: Game }) {
  const { hasSave } = useUi();
  const [asking, setAsking] = useState(false);
  const [name, setName] = useState('');
  const [leaving, setLeaving] = useState(false);
  const saved = hasSave ? loadProfile() : null;
  const touchOnly = useTouchOnly();
  const go = (fresh: boolean) => {
    setLeaving(true);
    void game.start(fresh, name.trim() || 'Pilot');
  };
  return (
    <main className={`menu ${leaving ? 'leaving' : ''}`}>
      <Wordmark />
      {touchOnly ? (
        <p className="needs">
          Orion is flown with a keyboard and mouse, or a gamepad. Connect one, or open this page on
          a computer.
        </p>
      ) : null}
      {asking ? (
        <form
          className="newgame"
          onSubmit={(e) => {
            e.preventDefault();
            go(true);
          }}
        >
          <label htmlFor="callsign">Your callsign</label>
          <input
            id="callsign"
            maxLength={18}
            value={name}
            placeholder="Pilot"
            autoComplete="off"
            onChange={(e) => setName(e.target.value)}
            ref={(el) => el?.focus()}
          />
          {saved ? <p>This replaces your current career.</p> : null}
          <div className="row">
            <button type="submit" className="big">
              Start flying
            </button>
            <button type="button" className="plain" data-back onClick={() => setAsking(false)}>
              Back
            </button>
          </div>
        </form>
      ) : (
        <Sequencer
          key={hasSave ? 'saved' : 'new'}
          game={game}
          items={[
            ...(saved
              ? [
                  {
                    label: 'Continue',
                    note: `${saved.callsign}, ${formatCredits(saved.credits)} cr`,
                    steps: 'x...x...x...x...',
                    run: () => go(false),
                  },
                ]
              : []),
            {
              label: 'New career',
              steps: saved ? 'x..x..x...x.....' : 'x...x...x...x...',
              run: () => setAsking(true),
            },
            {
              label: 'Missions',
              note: 'Dogfight, ring run, mining shift',
              steps: 'x.x...x.x.x...x.',
              run: () => game.open('missions'),
            },
            { label: 'Settings', steps: '..x...x...x...x.', run: () => game.open('settings') },
            { label: 'Controls', steps: 'x.xx.xx.x.xx.x.x', run: () => game.open('controls') },
            { label: 'Credits', steps: '....x.......x...', run: () => game.open('credits') },
            ...(desktop
              ? [{ label: 'Quit', steps: 'x...............', run: () => desktop!.quit() }]
              : []),
          ]}
        />
      )}
    </main>
  );
}

function Pause({ game }: { game: Game }) {
  return (
    <main className="menu pause">
      <h1 className="paused">Paused</h1>
      <Sequencer
        game={game}
        items={[
          { label: 'Resume', steps: 'x...x...x...x...', run: () => game.close() },
          ...(game.sortie
            ? [
                {
                  label: 'Restart mission',
                  steps: 'x..x..x...x.....',
                  run: () => void game.startSortie(game.sortie!.spec.id, game.sortie!.ship),
                },
              ]
            : [
                {
                  label: 'Contracts',
                  steps: 'x..x..x...x.....',
                  run: () => game.open('journal'),
                },
              ]),
          { label: 'Settings', steps: '..x...x...x...x.', run: () => game.open('settings') },
          { label: 'Controls', steps: 'x.xx.xx.x.xx.x.x', run: () => game.open('controls') },
          {
            label: 'Main menu',
            note: game.sortie ? 'Leaves the mission' : 'Your career is saved',
            steps: '....x.......x...',
            run: () => {
              game.quitToMenu();
            },
          },
        ]}
      />
    </main>
  );
}

function Death({ game }: { game: Game }) {
  const [gone, setGone] = useState(false);
  return (
    <main className="death">
      <h1>{game.deathNote}</h1>
      <p>
        The insurer prints you a new {game.spec.name} for {formatCredits(game.excess)} cr. Cargo,
        sealed freight and any convoy you were guarding are gone.
      </p>
      <button
        type="button"
        className="big"
        disabled={gone}
        onClick={() => {
          setGone(true);
          void game.respawn();
        }}
      >
        Wake up at the dock
      </button>
    </main>
  );
}

function Credits({ onClose }: { onClose: () => void }) {
  return (
    <Shell title="Credits" onClose={onClose}>
      <div className="prose">
        <p>
          Orion flies through a galaxy built from measurements. The near stars, the known planets
          and the ground of Earth, Mars and the Moon are real data. The rest is generated to fit
          what surveys say is there.
        </p>
        <dl>
          <dt>Stars</dt>
          <dd>
            HYG Database v4.1 by David Nash, CC BY-SA 4.0. Hipparcos, Yale and Gliese catalogues.
          </dd>
          <dt>Exoplanets</dt>
          <dd>
            NASA Exoplanet Archive, operated by Caltech under contract with NASA under the Exoplanet
            Exploration Program.
          </dd>
          <dt>Mars and Moon elevation</dt>
          <dd>MOLA on Mars Global Surveyor and LOLA on Lunar Reconnaissance Orbiter, NASA PDS.</dd>
          <dt>Earth elevation</dt>
          <dd>ETOPO1, NOAA National Centers for Environmental Information.</dd>
          <dt>Planet maps</dt>
          <dd>Solar System Scope, CC BY 4.0, through Wikimedia Commons.</dd>
          <dt>Planet positions</dt>
          <dd>Approximate Keplerian elements, JPL Solar System Dynamics.</dd>
          <dt>Ships, station and settlements</dt>
          <dd>Modelled in Blender by GPT 6.3 Astra.</dd>
          <dt>Music</dt>
          <dd>Synthesised from code written for this game.</dd>
          <dt>Sound effects and voices</dt>
          <dd>Generated with ElevenLabs, then cut and mixed for the game.</dd>
          <dt>Typefaces</dt>
          <dd>Saira by Omnibus-Type, SIL Open Font License.</dd>
          <dt>Built with</dt>
          <dd>three.js, React, Vite and TypeScript.</dd>
        </dl>
      </div>
    </Shell>
  );
}
