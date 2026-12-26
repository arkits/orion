import { useState } from 'react';
import { SHIPS, SHIP_IDS, type ShipId } from '../game/data.ts';
import type { Game } from '../game/game.ts';
import { SORTIES, bests, type SortieId } from '../game/sorties.ts';
import { Shell } from './bits.tsx';

const IDS = Object.keys(SORTIES) as SortieId[];

/** A small drawing of what each mission is: arcs meeting, gates in a row, a cracked rock. */
function Emblem({ id }: { id: SortieId }) {
  return (
    <svg className="emblem" viewBox="0 0 320 120" aria-hidden>
      {id === 'dogfight' ? (
        <>
          <path d="M-10 108C90 104 150 84 176 40" />
          <path d="M330 18C250 14 196 26 176 40" className="foe" />
          <path d="M330 92C262 98 204 84 176 40" className="foe" />
          <path d="M176 26l5 24-5-5-5 5z" className="solid" />
          <circle cx="176" cy="40" r="22" />
        </>
      ) : null}
      {id === 'rings' ? (
        <>
          {[
            [40, 74, 30],
            [112, 46, 23],
            [174, 62, 17],
            [226, 40, 12],
            [266, 52, 8],
            [296, 44, 5],
          ].map(([x, y, r]) => (
            <ellipse key={x} cx={x} cy={y} rx={r! * 0.62} ry={r} />
          ))}
          <path
            d="M-10 92C20 86 28 74 40 74S92 46 112 46s46 16 62 16 38-22 52-22 26 12 40 12 20-8 30-8"
            className="foe"
          />
        </>
      ) : null}
      {id === 'canyon' ? (
        <>
          <path d="M-10 6L60 22 88 60 122 84M330 -4L262 20 236 58 196 82" />
          <path d="M-10 58L52 74 96 100M330 44L276 70 226 98" />
          <path d="M122 84l18-10 22 4 34 4" />
          <path d="M92 130C104 112 150 110 152 96S140 84 150 78" className="foe" />
          <path d="M92 104l7 18-7-4-7 4z" className="solid" />
        </>
      ) : null}
      {id === 'cave' ? (
        <>
          <path d="M-10 26L36 14l9 30 9-28 40-8 12 44 12-45 62-3 8 27 9-26 50 6 10 40 11-37 72 14" />
          <path d="M-10 104l52-8 10-24 12 22 68 4 60-2 12-30 14 28 112 10" />
          <circle cx="160" cy="62" r="19" />
          <path d="M-10 74C40 78 92 72 160 62S262 60 330 72" className="foe" />
        </>
      ) : null}
      {id === 'dig' ? (
        <>
          <path d="M196 22l44-10 46 22 14 40-34 34-52-2-32-34z" />
          <path d="M196 22l36 36-46 14M232 58l34 50M232 58l54-24" />
          <path d="M-10 104L216 62" className="foe" />
          <circle cx="216" cy="62" r="6" className="solid" />
        </>
      ) : null}
    </svg>
  );
}

export function Missions({ game, onClose }: { game: Game; onClose: () => void }) {
  const [ships, setShips] = useState<Record<SortieId, ShipId>>(
    () => Object.fromEntries(IDS.map((id) => [id, SORTIES[id].ship])) as Record<SortieId, ShipId>,
  );
  const [leaving, setLeaving] = useState(false);
  const best = bests();
  return (
    <Shell title="Missions" onClose={onClose} className="missions">
      <div className="missionlist">
        {IDS.map((id) => {
          const m = SORTIES[id];
          const top = best[id];
          return (
            <article key={id}>
              <Emblem id={id} />
              <h4>{m.name}</h4>
              <p className="where">
                {m.place}, about {m.length}
              </p>
              <p>{m.brief}</p>
              <div className="pick" role="radiogroup" aria-label={`Ship for ${m.name}`}>
                {SHIP_IDS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    role="radio"
                    aria-checked={ships[id] === s}
                    className={ships[id] === s ? 'on' : ''}
                    style={{ '--ship': SHIPS[s].color } as React.CSSProperties}
                    onClick={() => setShips((v) => ({ ...v, [id]: s }))}
                  >
                    {SHIPS[s].name}
                    <small>{SHIPS[s].role}</small>
                  </button>
                ))}
              </div>
              <div className="row">
                <button
                  type="button"
                  className="big"
                  disabled={leaving}
                  onClick={() => {
                    setLeaving(true);
                    void game.startSortie(id, ships[id]);
                  }}
                >
                  Launch
                </button>
                {top ? (
                  <span className="best">
                    <b>{top.rank}</b> {top.score.toLocaleString('en-US')}
                  </span>
                ) : (
                  <span className="best">Not flown yet</span>
                )}
              </div>
            </article>
          );
        })}
      </div>
      <p className="fineprint">
        Ships are on loan and nothing here touches your career. Try any of them before you buy.
      </p>
    </Shell>
  );
}

export function Debrief({ game }: { game: Game }) {
  const r = game.sortie?.result;
  const [busy, setBusy] = useState(false);
  if (!r) return null;
  const best = bests()[r.id];
  return (
    <main className={`debrief ${r.won ? '' : 'lost'}`}>
      <p className="where">{SORTIES[r.id].name}</p>
      <h1>{r.title}</h1>
      <div className="tally">
        <div className={`rank r${r.rank}`} aria-label={`Rank ${r.rank}`}>
          {r.rank}
        </div>
        <div>
          <strong>{r.score.toLocaleString('en-US')}</strong>
          <span>
            {r.record ? 'New best' : best ? `Best ${best.score.toLocaleString('en-US')}` : ''}
          </span>
          <dl>
            {r.lines.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
      <div className="row">
        <button
          type="button"
          className="big"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void game.startSortie(r.id, r.ship);
          }}
        >
          Fly it again
        </button>
        <button
          type="button"
          className="plain"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            game.quitToMenu();
          }}
        >
          Main menu
        </button>
      </div>
    </main>
  );
}
