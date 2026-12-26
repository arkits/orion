import type { Game } from '../game/game.ts';
import { formatCredits } from '../core/math.ts';
import { COMMODITIES, COMMODITY_IDS, UPGRADE_IDS, UPGRADES } from '../game/data.ts';
import { MEDAL_NAMES } from '../game/records.ts';
import { cargoSpace, cargoUsed, freightUsed, type Profile } from '../game/save.ts';
import { Shell, useRevision } from './bits.tsx';

/** Gold, silver and bronze won on the canyon and cave runs. */
const medals = (won: Profile['medals']) => {
  const all = Object.values(won ?? {});
  const text = [3, 2, 1]
    .map((m) => [all.filter((x) => x === m).length, MEDAL_NAMES[m]!.toLowerCase()] as const)
    .filter(([n]) => n)
    .map(([n, name]) => `${n} ${name}`);
  return text.join(', ') || 'None';
};

export function Journal({ game, onClose }: { game: Game; onClose: () => void }) {
  useRevision();
  const p = game.profile;
  const s = game.ship;
  const held = COMMODITY_IDS.filter((id) => (s.cargo[id] ?? 0) > 0);
  const hours = p.played / 3600;
  return (
    <Shell
      title={p.callsign}
      onClose={onClose}
      aside={`${formatCredits(p.credits)} cr`}
      className="journal"
    >
      <div className="columns">
        <section>
          <h3>Contracts</h3>
          {p.missions.length === 0 ? (
            <p>No contracts. Any station or settlement has a board.</p>
          ) : null}
          {p.missions.map((m) => (
            <article key={m.id} className="job">
              <h4>{m.title}</h4>
              <p>{m.text}</p>
              <div className="row">
                <b>{formatCredits(m.reward)} cr</b>
                {m.kills ? (
                  <span>
                    {m.done} of {m.kills} done
                  </span>
                ) : null}
                <button
                  type="button"
                  className="plain"
                  onClick={() => game.setNav(m.kind === 'convoy' ? m.origin : m.target)}
                >
                  Set course
                </button>
                <button type="button" className="plain danger" onClick={() => game.abandon(m.id)}>
                  Drop
                </button>
              </div>
            </article>
          ))}
        </section>
        <section>
          <h3>
            {game.spec.name} hold, {cargoUsed(s) + freightUsed(p)} of {cargoSpace(s)}
          </h3>
          <table>
            <tbody>
              {held.map((id) => (
                <tr key={id}>
                  <td>{COMMODITIES[id].name}</td>
                  <td className="num">{s.cargo[id]}</td>
                </tr>
              ))}
              {freightUsed(p) ? (
                <tr>
                  <td>Sealed freight</td>
                  <td className="num">{freightUsed(p)}</td>
                </tr>
              ) : null}
              {!held.length && !freightUsed(p) ? (
                <tr>
                  <td>Empty</td>
                  <td />
                </tr>
              ) : null}
            </tbody>
          </table>
          <h3>Fitted</h3>
          <table>
            <tbody>
              {UPGRADE_IDS.map((id) => (
                <tr key={id}>
                  <td>{UPGRADES[id].name}</td>
                  <td className="num">{s.upgrades[id] ? `Level ${s.upgrades[id]}` : 'Stock'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section>
          <h3>Career</h3>
          <table>
            <tbody>
              {(
                [
                  ['In the seat', `${hours.toFixed(1)} h`],
                  ['Light years jumped', formatCredits(p.stats.lightYears)],
                  ['Systems visited', p.visited.length],
                  ['Worlds landed on', p.landedOn.length],
                  ['Raiders destroyed', p.stats.kills],
                  ['Units mined', p.stats.mined],
                  ['Course medals', medals(p.medals)],
                  ['Earned', `${formatCredits(p.stats.earned)} cr`],
                  ['Ships lost', p.stats.deaths],
                  ['Wingmen', p.crew?.map((w) => w.name).join(', ') || 'None'],
                  ['Fines owed', p.fines ? `${formatCredits(p.fines)} cr` : 'None'],
                ] as const
              ).map(([k, v]) => (
                <tr key={k}>
                  <td>{k}</td>
                  <td className="num">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </Shell>
  );
}
