import { useEffect, useState } from 'react';
import {
  ACTION_NAMES,
  DEFAULT_BINDINGS,
  keyLabel,
  padLabel,
  type Action,
  type Bindings,
} from '../core/input.ts';
import { desktop } from '../core/desktop.ts';
import type { Game } from '../game/game.ts';
import { PRESETS, type Preset, type Settings } from '../settings.ts';
import { allowTelemetry } from '../telemetry.ts';
import { Choice, Shell, StepSlider, Toggle } from './bits.tsx';
import { useUi } from './store.ts';

const TABS = ['Graphics', 'Sound', 'Controls', 'Game'] as const;
const pct = (v: number) => `${Math.round(v * 100)}%`;

export function SettingsPanel({ game, onClose }: { game: Game; onClose: () => void }) {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Graphics');
  const { settings } = useUi();
  const set = (patch: Partial<Settings>) => game.applySettings({ ...settings, ...patch });
  const gfx = (patch: Partial<Settings['graphics']>) =>
    set({ graphics: { ...settings.graphics, ...patch }, preset: 'custom' });
  const look = (patch: Partial<Settings['graphics']>) =>
    set({ graphics: { ...settings.graphics, ...patch } });
  const g = settings.graphics;
  const vol = (patch: Partial<Settings['volume']>) =>
    set({ volume: { ...settings.volume, ...patch } });
  return (
    <Shell title="Settings" onClose={onClose} className="settings">
      <nav className="tabs">
        {TABS.map((t) => (
          <button key={t} type="button" className={t === tab ? 'on' : ''} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </nav>
      <div className="pane">
        {tab === 'Graphics' ? (
          <>
            <Row name="Quality" help="Sets resolution, shadows, terrain, clouds and air together.">
              <Choice<Preset>
                label="Quality"
                value={settings.preset}
                options={[
                  ['low', 'Low'],
                  ['medium', 'Medium'],
                  ['high', 'High'],
                  ['ultra', 'Ultra'],
                ]}
                onChange={(preset) =>
                  set({
                    preset,
                    graphics: {
                      ...PRESETS[preset as keyof typeof PRESETS],
                      bloom: g.bloom,
                      grain: g.grain,
                      aberration: g.aberration,
                      gamma: g.gamma,
                      flare: g.flare,
                    },
                  })
                }
              />
            </Row>
            <Row name="Full screen">
              <FullScreen />
            </Row>
            <Row name="Resolution scale">
              <StepSlider
                label="Resolution scale"
                min={0.4}
                max={1.2}
                value={g.renderScale}
                format={pct}
                onChange={(renderScale) => gfx({ renderScale })}
              />
            </Row>
            <Row
              name="Hold the frame rate"
              help="Lowers the resolution for a moment when the scene gets heavy."
            >
              <Toggle
                label="Hold the frame rate"
                value={settings.dynamicResolution}
                onChange={(dynamicResolution) => set({ dynamicResolution })}
              />
            </Row>
            <Row name="Antialiasing">
              <Choice
                label="Antialiasing"
                value={g.msaa}
                options={[
                  [0, 'Off'],
                  [2, '2x'],
                  [4, '4x'],
                ]}
                onChange={(msaa) => gfx({ msaa })}
              />
            </Row>
            <Row name="Shadows">
              <Choice
                label="Shadows"
                value={g.shadows}
                options={[
                  [0, 'Off'],
                  [1024, 'Low'],
                  [2048, 'High'],
                  [4096, 'Ultra'],
                ]}
                onChange={(shadows) => gfx({ shadows })}
              />
            </Row>
            <Row name="Terrain detail">
              <StepSlider
                label="Terrain detail"
                min={0.4}
                max={2}
                value={g.terrainDetail}
                format={pct}
                onChange={(terrainDetail) => gfx({ terrainDetail })}
              />
            </Row>
            <Row name="Clouds">
              <Choice
                label="Clouds"
                value={g.cloudSteps}
                options={[
                  [0, 'Off'],
                  [16, 'Low'],
                  [28, 'Medium'],
                  [40, 'High'],
                  [64, 'Ultra'],
                ]}
                onChange={(cloudSteps) => gfx({ cloudSteps })}
              />
            </Row>
            <Row name="Atmosphere">
              <Choice
                label="Atmosphere"
                value={g.airSteps}
                options={[
                  [10, 'Low'],
                  [12, 'Medium'],
                  [16, 'High'],
                  [24, 'Ultra'],
                ]}
                onChange={(airSteps) => gfx({ airSteps })}
              />
            </Row>
            <Row name="Field of view">
              <StepSlider
                label="Field of view"
                min={52}
                max={100}
                value={settings.fov}
                format={(v) => `${Math.round(v)}°`}
                onChange={(fov) => set({ fov })}
              />
            </Row>
            <Row name="Brightness">
              <StepSlider
                label="Brightness"
                min={0.6}
                max={1.4}
                value={g.gamma}
                format={pct}
                onChange={(gamma) => look({ gamma })}
              />
            </Row>
            <Row name="Bloom">
              <StepSlider
                label="Bloom"
                min={0}
                max={2}
                value={g.bloom}
                format={pct}
                onChange={(bloom) => look({ bloom })}
              />
            </Row>
            <Row name="Lens flare">
              <StepSlider
                label="Lens flare"
                min={0}
                max={2}
                value={g.flare}
                format={pct}
                onChange={(flare) => look({ flare })}
              />
            </Row>
            <Row name="Film grain">
              <StepSlider
                label="Film grain"
                min={0}
                max={1}
                value={g.grain}
                format={pct}
                onChange={(grain) => look({ grain })}
              />
            </Row>
            <Row name="Lens fringing">
              <StepSlider
                label="Lens fringing"
                min={0}
                max={1}
                value={g.aberration}
                format={pct}
                onChange={(aberration) => look({ aberration })}
              />
            </Row>
          </>
        ) : null}
        {tab === 'Sound' ? (
          <>
            {(
              [
                ['master', 'Everything'],
                ['music', 'Music'],
                ['effects', 'Ships and weapons'],
                ['voice', 'Ship voice'],
                ['interface', 'Interface'],
              ] as const
            ).map(([key, name]) => (
              <Row key={key} name={name}>
                <StepSlider
                  label={name}
                  min={0}
                  max={1}
                  value={settings.volume[key]}
                  format={pct}
                  onChange={(v) => vol({ [key]: v })}
                />
              </Row>
            ))}
          </>
        ) : null}
        {tab === 'Controls' ? (
          <>
            <Row name="Mouse sensitivity">
              <StepSlider
                label="Mouse sensitivity"
                min={0.2}
                max={3}
                value={settings.sensitivity}
                format={pct}
                onChange={(sensitivity) => set({ sensitivity })}
              />
            </Row>
            <Row name="Invert pitch">
              <Toggle
                label="Invert pitch"
                value={settings.invertY}
                onChange={(invertY) => set({ invertY })}
              />
            </Row>
            <Controls game={game} />
          </>
        ) : null}
        {tab === 'Game' ? (
          <>
            <Row name="Guidance" help="First-flight objectives in the top left.">
              <Toggle
                label="Guidance"
                value={settings.hints}
                onChange={(hints) => set({ hints })}
              />
            </Row>
            <Row name="Camera shake">
              <StepSlider
                label="Camera shake"
                min={0}
                max={1.6}
                value={settings.shake}
                format={pct}
                onChange={(shake) => set({ shake })}
              />
            </Row>
            <Row name="HUD size">
              <StepSlider
                label="HUD size"
                min={0.7}
                max={1.5}
                value={settings.hudScale}
                format={pct}
                onChange={(hudScale) => set({ hudScale })}
              />
            </Row>
            <Row
              name="Crash reports"
              help="Sends errors, load times and graphics details to the developer."
            >
              <Toggle
                label="Crash reports"
                value={settings.reports}
                onChange={(reports) => {
                  allowTelemetry(reports);
                  set({ reports });
                }}
              />
            </Row>
          </>
        ) : null}
      </div>
    </Shell>
  );
}

function Row({ name, help, children }: { name: string; help?: string; children: React.ReactNode }) {
  return (
    <div className="setting">
      <div>
        <b>{name}</b>
        {help ? <small>{help}</small> : null}
      </div>
      {children}
    </div>
  );
}

const GROUPS: [string, Action[]][] = [
  [
    'Flying',
    [
      'throttleUp',
      'throttleDown',
      'stop',
      'strafeLeft',
      'strafeRight',
      'strafeUp',
      'strafeDown',
      'rollLeft',
      'rollRight',
      'boost',
      'decouple',
    ],
  ],
  ['Travel', ['cruise', 'fold', 'respond', 'gear', 'autoland', 'map']],
  [
    'Combat and mining',
    ['fire', 'altFire', 'missile', 'decoy', 'tool', 'scan', 'nextTarget', 'nearestHostile'],
  ],
  ['Wing and choices', ['wingAttack', 'wingForm', 'answer1', 'answer2', 'answer3']],
  ['Pilot', ['camera', 'freelook', 'lights', 'interact', 'leaveSeat', 'jump', 'journal', 'pause']],
];

function FullScreen() {
  const [query] = useState(() => matchMedia('(display-mode: fullscreen)'));
  const [on, setOn] = useState(query.matches);
  useEffect(() => {
    const look = () => setOn(query.matches);
    query.addEventListener('change', look);
    return () => query.removeEventListener('change', look);
  }, [query]);
  const change = (want: boolean) => {
    if (want === on) return;
    if (desktop) desktop.fullscreen();
    else if (want) void document.documentElement.requestFullscreen().catch(() => {});
    else void document.exitFullscreen().catch(() => {});
  };
  return <Toggle label="Full screen" value={on} onChange={change} />;
}

const PAD_HELP: Action[] = [
  ...(['strafeUp', 'strafeDown', 'boost', 'stop', 'cruise', 'fold', 'autoland', 'gear'] as const),
  ...([
    'fire',
    'missile',
    'decoy',
    'tool',
    'scan',
    'respond',
    'nearestHostile',
    'nextTarget',
    'wingAttack',
    'answer1',
    'answer2',
    'answer3',
  ] as const),
  ...(['interact', 'leaveSeat', 'camera', 'lights', 'map', 'journal', 'pause'] as const),
];

/** Every binding, each one a button that listens for the next key. */
export function Controls({ game }: { game: Game }) {
  const { settings } = useUi();
  const [listening, setListening] = useState<Action | null>(null);
  useEffect(() => {
    if (!listening) return;
    const take = (code: string) => {
      const next = structuredClone(settings.bindings) as Bindings;
      if (code !== 'Escape' || listening === 'pause') next[listening] = [code];
      game.applySettings({ ...settings, bindings: next });
      setListening(null);
    };
    const key = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      take(e.code);
    };
    const mouse = (e: MouseEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      take(`Mouse${e.button}`);
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('mousedown', mouse, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('mousedown', mouse, true);
    };
  }, [listening, settings, game]);
  return (
    <div className="bindings">
      {GROUPS.map(([title, actions]) => (
        <section key={title}>
          <h3>{title}</h3>
          {actions.map((a) => (
            <div key={a} className="binding">
              <span>{ACTION_NAMES[a]}</span>
              <button
                type="button"
                className={listening === a ? 'listening' : ''}
                onClick={() => setListening(a)}
              >
                {listening === a ? 'Press a key' : keyLabel(settings.bindings[a][0])}
              </button>
            </div>
          ))}
        </section>
      ))}
      <section>
        <h3>Gamepad</h3>
        <p>
          Standard pads work as they are, menus included. The left stick strafes and sets throttle,
          the right stick steers. Hold LB and the left stick rolls instead.
        </p>
        {PAD_HELP.map((a) => (
          <div key={a} className="binding">
            <span>{ACTION_NAMES[a]}</span>
            <kbd>{padLabel(a)}</kbd>
          </div>
        ))}
        <button
          type="button"
          className="plain"
          onClick={() =>
            game.applySettings({ ...settings, bindings: structuredClone(DEFAULT_BINDINGS) })
          }
        >
          Restore default keys
        </button>
      </section>
    </div>
  );
}
