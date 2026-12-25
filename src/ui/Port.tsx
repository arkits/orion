import { useState } from 'react';
import type { Game } from '../game/game.ts';
import { formatCredits } from '../core/math.ts';
import {
  COMMODITIES,
  ECONOMY_NAMES,
  MAX_UPGRADE,
  SHIP_IDS,
  SHIPS,
  UPGRADE_IDS,
  UPGRADES,
  upgradePrice,
  type CommodityId,
} from '../game/data.ts';
import { market, missionBoard } from '../game/economy.ts';
import { cargoSpace, cargoUsed, freightUsed, holdFree } from '../game/save.ts';
import { Shell, useRevision } from './bits.tsx';

const TABS = ['Market', 'Contracts', 'Shipyard', 'Dock'] as const;

export function PortPanel({ game, onClose }: { game: Game; onClose: () => void }) {
  useRevision();
  const [tab, setTab] = useState<(typeof TABS)[number]>('Market');
  const port = game.port!;
  const p = game.profile;
  const s = game.ship;
  return (
    <Shell
      title={port.name}
      onClose={onClose}
      className="port"
      aside={
        <>
          <span>{ECONOMY_NAMES[port.economy]}</span>
          <span>
            Hold {cargoUsed(s) + freightUsed(p)}/{cargoSpace(s)}
          </span>
          <b>{formatCredits(p.credits)} cr</b>
        </>
      }
    >
      <nav className="tabs">
        {TABS.map((t) => (
          <button key={t} type="button" className={t === tab ? 'on' : ''} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </nav>
      <div className="pane">
        {tab === 'Market' ? <Market game={game} /> : null}
        {tab === 'Contracts' ? <Board game={game} /> : null}
        {tab === 'Shipyard' ? <Yard game={game} /> : null}
        {tab === 'Dock' ? <Dock game={game} /> : null}
      </div>
    </Shell>
  );
}

function Market({ game }: { game: Game }) {
  useRevision();
  const [lot, setLot] = useState(1);
  const port = game.port!;
  const quotes = market(port, game.now, game.profile.pressure);
  const cargo = game.ship.cargo;
  const rows = [...quotes].sort(
    (a, b) =>
      Number(!!cargo[b.id]) - Number(!!cargo[a.id]) || Number(b.buy > 0) - Number(a.buy > 0),
  );
  const free = holdFree(game.profile);
  return (
    <>
      <div className="lots" role="radiogroup" aria-label="Units per trade">
        <span>Units per trade</span>
        {[1, 5, 20, 999].map((n) => (
          <button key={n} type="button" className={lot === n ? 'on' : ''} onClick={() => setLot(n)}>
            {n === 999 ? 'Max' : n}
          </button>
        ))}
      </div>
      <table className="market">
        <thead>
          <tr>
            <th>Goods</th>
            <th>Against average</th>
            <th className="num">Stock</th>
            <th className="num">Buy</th>
            <th />
            <th className="num">Aboard</th>
            <th className="num">Sell</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((q) => {
            const have = cargo[q.id as CommodityId] ?? 0;
            return (
              <tr key={q.id} className={have ? 'held' : ''}>
                <td>{COMMODITIES[q.id].name}</td>
                <td>
                  <Trend value={q.trend} />
                </td>
                <td className="num">{q.buy ? q.stock : ''}</td>
                <td className="num">{q.buy ? formatCredits(q.buy) : ''}</td>
                <td>
                  {q.buy ? (
                    <button
                      type="button"
                      disabled={!q.stock || !free || game.profile.credits < q.buy}
                      onClick={() => game.buy(q.id, lot)}
                    >
                      Buy
                    </button>
                  ) : null}
                </td>
                <td className="num">{have || ''}</td>
                <td className="num">{formatCredits(q.sell)}</td>
                <td>
                  <button type="button" disabled={!have} onClick={() => game.sell(q.id, lot)}>
                    Sell
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

/** Eight cells either side of the galactic average: left is cheap, right is dear. */
function Trend({ value }: { value: number }) {
  const n = Math.round(Math.abs(value) * 8);
  return (
    <span className="trend" title={value < 0 ? 'Cheaper than average' : 'Dearer than average'}>
      {Array.from({ length: 16 }, (_, i) => {
        const on = value < 0 ? i < 8 && i >= 8 - n : i >= 8 && i < 8 + n;
        return <i key={i} className={on ? (value < 0 ? 'cheap' : 'dear') : ''} />;
      })}
    </span>
  );
}

function Board({ game }: { game: Game }) {
  useRevision();
  const port = game.port!;
  const jobs = missionBoard(game.system, port, game.now).filter(
    (m) => !game.profile.taken.includes(m.id),
  );
  if (!jobs.length)
    return <p className="empty">The board is clear. New work comes in every half hour.</p>;
  return (
    <div className="board">
      {jobs.map((m) => (
        <article key={m.id} className={`job ${m.kind}`}>
          <h4>{m.title}</h4>
          <p>{m.text}</p>
          <div className="row">
            <b>{formatCredits(m.reward)} cr</b>
            <span>{m.client}</span>
            <button type="button" onClick={() => game.accept(m)}>
              Accept
            </button>
          </div>
        </article>
      ))}
    </div>
  );
}

const STATS = [
  ['Speed', (s: (typeof SHIPS)['mintaka']) => s.speed / 400],
  ['Agility', (s: (typeof SHIPS)['mintaka']) => s.turn[0] / 1.3],
  ['Shield', (s: (typeof SHIPS)['mintaka']) => s.shield / 380],
  ['Hull', (s: (typeof SHIPS)['mintaka']) => s.hull / 480],
  ['Firepower', (s: (typeof SHIPS)['mintaka']) => (s.damage * s.fireRate) / 145],
  ['Cargo', (s: (typeof SHIPS)['mintaka']) => s.cargo / 96],
  ['Mining', (s: (typeof SHIPS)['mintaka']) => s.mining / 3],
  ['Jump range', (s: (typeof SHIPS)['mintaka']) => Math.log10(s.jumpRange / 600) / 1.65],
] as const;

function Yard({ game }: { game: Game }) {
  useRevision();
  const p = game.profile;
  return (
    <div className="yard">
      {SHIP_IDS.map((id) => {
        const s = SHIPS[id];
        const owned = p.ships.some((o) => o.id === id);
        const active = p.active === id;
        return (
          <article
            key={id}
            className={active ? 'active' : ''}
            style={{ '--ship': s.color } as React.CSSProperties}
          >
            <h4>{s.name}</h4>
            <small>{s.role}</small>
            <p>{s.blurb}</p>
            <dl>
              {STATS.map(([name, f]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd className="cells mini">
                    {Array.from({ length: 16 }, (_, i) => (
                      <i key={i} className={i < Math.round(Math.min(1, f(s)) * 16) ? 'on' : ''} />
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
            <button
              type="button"
              disabled={active || (!owned && p.credits < s.price)}
              onClick={() => game.chooseShip(id)}
            >
              {active
                ? 'You are flying it'
                : owned
                  ? 'Bring it to the pad'
                  : `Buy for ${formatCredits(s.price)} cr`}
            </button>
          </article>
        );
      })}
    </div>
  );
}

function Dock({ game }: { game: Game }) {
  useRevision();
  const s = game.ship;
  const p = game.profile;
  const c = game.craft;
  const service = (
    kind: 'repair' | 'refuel' | 'rearm',
    name: string,
    cost: number,
    state: string,
  ) => (
    <div className="setting" key={kind}>
      <div>
        <b>{name}</b>
        <small>{state}</small>
      </div>
      <button
        type="button"
        disabled={cost <= 0 || p.credits < cost}
        onClick={() => game.service(kind)}
      >
        {cost <= 0 ? 'Nothing to do' : `${formatCredits(cost)} cr`}
      </button>
    </div>
  );
  return (
    <div className="columns two">
      <section>
        <h3>Services</h3>
        {service(
          'repair',
          'Repair hull',
          game.repairCost,
          `Hull at ${Math.round((c.hull / c.maxHull) * 100)}%`,
        )}
        {service(
          'refuel',
          'Fill the tank',
          game.refuelCost,
          `Fuel at ${Math.round(s.fuel * 100)}%`,
        )}
        {service(
          'rearm',
          'Load missiles',
          game.rearmCost,
          `${s.missiles} of ${game.spec.missiles} on the rails`,
        )}
      </section>
      <section>
        <h3>Upgrades for {game.spec.name}</h3>
        {UPGRADE_IDS.map((id) => {
          const level = s.upgrades[id] ?? 0;
          const cost = upgradePrice(id, level);
          return (
            <div className="setting" key={id}>
              <div>
                <b>{UPGRADES[id].name}</b>
                <small>
                  Level {level} of {MAX_UPGRADE}, +{Math.round(UPGRADES[id].gain * 100)}%{' '}
                  {UPGRADES[id].effect} each
                </small>
              </div>
              <button
                type="button"
                disabled={level >= MAX_UPGRADE || p.credits < cost}
                onClick={() => game.buyUpgrade(id)}
              >
                {level >= MAX_UPGRADE ? 'Maxed' : `${formatCredits(cost)} cr`}
              </button>
            </div>
          );
        })}
      </section>
    </div>
  );
}
