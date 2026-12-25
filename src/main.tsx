import { createRoot } from 'react-dom/client';
import { Audio } from './audio/audio.ts';
import { Game } from './game/game.ts';
import { Pipeline } from './render/pipeline.ts';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { describeMachine, report, startTelemetry } from './telemetry.ts';
import { App } from './ui/App.tsx';
import { Hud } from './ui/hud.ts';
import { Screens } from './ui/screens.ts';
import { ui } from './ui/store.ts';

const { settings } = ui.get();
startTelemetry(settings.reports);

const view = document.querySelector<HTMLCanvasElement>('#view')!;
const hudCanvas = document.querySelector<HTMLCanvasElement>('#hud')!;
const audio = new Audio();
audio.volume(settings.volume);
audio.preload();
for (const type of ['pointerdown', 'keydown'] as const)
  window.addEventListener(type, () => audio.unlock());

let game: Game | null = null;
try {
  if (!MeshoptDecoder.supported) throw new Error('No WebAssembly');
  const pipeline = new Pipeline(view, settings.graphics);
  game = new Game(view, pipeline, settings, audio);
  const gl = pipeline.renderer.getContext();
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  describeMachine({
    renderer: debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : 'unknown',
    reversedDepth: pipeline.reversed,
    width: pipeline.width,
    height: pipeline.height,
  });
} catch (error) {
  // Vercel's preview bot has no WebAssembly and would report every deploy.
  if (MeshoptDecoder.supported) report(error, 'graphics start');
  ui.set({
    error:
      'Orion needs WebGL 2 and WebAssembly. Turn on hardware acceleration, or try a current Chrome, Edge or Firefox.',
  });
}

createRoot(document.querySelector('#root')!).render(<App game={game} />);

if (game) {
  const g = game;
  if (import.meta.env.DEV || new URLSearchParams(location.search).has('debug'))
    Object.assign(window, { orion: g, ui });
  view.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    ui.set({ error: 'The graphics card reset. Reload to carry on from your last save.' });
    report(new Error('WebGL context lost'), 'graphics');
  });
  Promise.all([
    g.load((progress, status) => ui.set({ progress, status })),
    document.fonts.load('800 20px "Anybody Variable"'),
    document.fonts.load('400 20px "Martian Mono Variable"'),
  ])
    .then(() => {
      const hud = new Hud(hudCanvas);
      const screens = new Screens();
      g.drawHud = (game, dt) => hud.draw(game, dt);
      g.drawScreens = (game, dt) => screens.draw(game, dt);
      g.run();
    })
    .catch((error: unknown) => {
      report(error, 'loading');
      ui.set({ error: 'Loading failed. Check your connection and reload.' });
    });
}
