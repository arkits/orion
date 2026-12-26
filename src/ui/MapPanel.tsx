import { useEffect, useReducer, useRef, useState } from 'react';
import { formatDistance } from '../core/math.ts';
import { regionName, starDistance } from '../galaxy/catalog.ts';
import { describeStar } from '../galaxy/startypes.ts';
import type { CourseSpec, StarRef } from '../galaxy/types.ts';
import { ECONOMY_NAMES, SHIPS, SHIP_IDS } from '../game/data.ts';
import type { Game } from '../game/game.ts';
import type { NavPoint } from '../game/nav.ts';
import { MEDAL_NAMES, courseBests } from '../game/records.ts';
import { formatClock } from '../game/rings.ts';
import { LANDMARKS, StarMap } from '../map/starmap.ts';
import { useRevision } from './bits.tsx';

const KINDS: Record<string, string> = {
  terran: 'Living world',
  ocean: 'Ocean world',
  desert: 'Desert world',
  barren: 'Airless rock',
  lava: 'Lava world',
  ice: 'Ice world',
  toxic: 'Greenhouse world',
  gas: 'Gas giant',
  icegiant: 'Ice giant',
};

/** Mounts the map scene into the game loop and lays its controls on top. */
export function MapPanel({ game, onClose }: { game: Game; onClose: () => void }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [map] = useState(
    () => new StarMap(game, document.querySelector<HTMLCanvasElement>('#hud')!),
  );
  const [query, setQuery] = useState('');
  const press = useRef({ x: 0, y: 0, moved: 0 });
  useRevision();

  useEffect(() => {
    const quiet = map.listen(redraw);
    game.steerMap(map);
    const giveBack = game.takeScreen((dt) => map.frame(dt));
    return () => {
      quiet();
      giveBack();
      game.steerMap(null);
      map.dispose();
    };
  }, [game, map]);

  const local = map.system.star.id === game.system.star.id;
  return (
    <div className="map">
      <div
        className="mapstage"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          press.current = { x: e.clientX, y: e.clientY, moved: 0 };
        }}
        onPointerMove={(e) => {
          map.move(e.clientX, e.clientY);
          if (!e.buttons) return;
          const dx = e.clientX - press.current.x;
          const dy = e.clientY - press.current.y;
          press.current = {
            x: e.clientX,
            y: e.clientY,
            moved: press.current.moved + Math.abs(dx) + Math.abs(dy),
          };
          map.drag(dx, dy, e.buttons !== 1 || e.shiftKey);
        }}
        onClick={() => press.current.moved < 5 && map.click(false)}
        onDoubleClick={() => map.click(true)}
        onWheel={(e) => map.wheel(e.deltaY)}
        onContextMenu={(e) => e.preventDefault()}
      />
      <div className="maphead">
        <h2>{map.mode === 'galaxy' ? 'Milky Way' : map.system.star.name}</h2>
        <div className="choice" role="tablist">
          <button
            type="button"
            className={map.mode === 'system' ? 'on' : ''}
            onClick={() => map.setMode('system', local ? undefined : game.system)}
          >
            System
          </button>
          <button
            type="button"
            className={map.mode === 'galaxy' ? 'on' : ''}
            onClick={() => map.setMode('galaxy')}
          >
            Galaxy
          </button>
        </div>
        {map.mode === 'galaxy' ? (
          <Stars game={game} map={map} query={query} setQuery={setQuery} />
        ) : (
          <Places map={map} />
        )}
      </div>
      <button type="button" className="mapclose" onClick={onClose}>
        Close <kbd>Esc</kbd>
      </button>
      {map.mode === 'galaxy' && map.star ? (
        <StarInfo game={game} map={map} star={map.star} onClose={onClose} />
      ) : null}
      {map.mode === 'system' && map.nav ? (
        <PlaceInfo game={game} map={map} nav={map.nav} onClose={onClose} />
      ) : null}
      <p className="maphelp">
        {game.input.onPad
          ? 'Right stick turns, triggers zoom'
          : 'Drag to turn, right-drag to move, wheel to zoom, double-click to go closer'}
      </p>
    </div>
  );
}

function Stars({
  game,
  map,
  query,
  setQuery,
}: {
  game: Game;
  map: StarMap;
  query: string;
  setQuery: (q: string) => void;
}) {
  const from = game.system.star;
  const list = query.trim()
    ? game.catalog.search(query, 40)
    : LANDMARKS.map((n) => game.catalog.search(n, 1)[0]).filter((s): s is StarRef => !!s);
  return (
    <>
      <input
        value={query}
        placeholder="Find a star"
        aria-label="Find a star"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && list[0] && map.selectStar(list[0], true)}
      />
      <div className="results">
        {list.map((s) => (
          <button
            key={s.id}
            type="button"
            className={s.id === map.star?.id ? 'on' : ''}
            onClick={() => map.selectStar(s, true)}
          >
            {s.name}
            <span>{distanceLy(starDistance(s.pos, from.pos))}</span>
          </button>
        ))}
        {list.length ? null : <p>No star by that name</p>}
      </div>
    </>
  );
}

const distanceLy = (d: number) =>
  d === 0 ? 'here' : `${d < 100 ? d.toFixed(1) : Math.round(d).toLocaleString('en-US')} ly`;

function Places({ map }: { map: StarMap }) {
  const child = (n: NavPoint) =>
    n.kind === 'settlement' || n.kind === 'station' || n.kind === 'course'
      ? !!n.body
      : !!n.body?.parent;
  const order: NavPoint[] = [];
  const root = (n: NavPoint) => (n.body?.parent ?? n.body)?.id;
  for (const n of map.navs) {
    if (child(n)) continue;
    order.push(n);
    if (n.kind === 'body') order.push(...map.navs.filter((k) => child(k) && root(k) === n.key));
  }
  const star = order.findIndex((n) => n.kind === 'star');
  if (star > 0) order.unshift(...order.splice(star, 1));
  return (
    <div className="results places">
      {order.map((n) => {
        const d = map.distance(n);
        return (
          <button
            key={n.key}
            type="button"
            className={`${child(n) ? 'child' : ''} ${n.key === map.nav?.key ? 'on' : ''} ${n.kind}`}
            onClick={() => map.selectNav(n, true)}
          >
            {n.name}
            <span>{d === null ? '' : formatDistance(d)}</span>
          </button>
        );
      })}
    </div>
  );
}

function StarInfo({
  game,
  map,
  star,
  onClose,
}: {
  game: Game;
  map: StarMap;
  star: StarRef;
  onClose: () => void;
}) {
  const sys = map.look(star);
  const d = starDistance(star.pos, game.system.star.pos);
  const cost = game.jumpCost(star);
  const planets = sys.bodies.filter((b) => !b.parent);
  const known = planets.filter((b) => b.real).length;
  const here = d === 0;
  return (
    <aside className="mapinfo">
      <h3>{star.name}</h3>
      <p>
        {describeStar(star.spectral, star.mag)} in the {regionName(star.pos)}.{' '}
        {star.real ? 'Measured by astronomers.' : 'Generated from the density of this region.'}
      </p>
      <table>
        <tbody>
          <Fact name="Distance" value={distanceLy(d)} />
          <Fact
            name="Temperature"
            value={star.teff ? `${star.teff.toLocaleString('en-US')} K` : 'Unknown'}
          />
          <Fact
            name="Planets"
            value={known ? `${planets.length}, ${known} confirmed` : planets.length}
          />
          <Fact name="Moons" value={sys.bodies.length - planets.length} />
          <Fact
            name="Ports"
            value={sys.stations.length + sys.bodies.reduce((n, b) => n + b.settlements.length, 0)}
          />
          <Fact
            name="Patrols"
            value={sys.security > 0.66 ? 'Regular' : sys.security > 0.33 ? 'Thin' : 'None'}
          />
          {here ? null : (
            <Fact
              name="Fuel for the jump"
              value={`${Math.max(1, Math.round(cost * 100))}% of a tank`}
            />
          )}
        </tbody>
      </table>
      <button type="button" className="plain" onClick={() => map.setMode('system', sys)}>
        Look inside
      </button>
      {here ? null : (
        <button
          type="button"
          className="act"
          disabled={cost > game.ship.fuel}
          onClick={() => {
            game.plot(star);
            onClose();
          }}
        >
          {cost > game.ship.fuel
            ? 'Out of range'
            : game.destination?.id === star.id
              ? 'Course is set'
              : 'Plot jump'}
        </button>
      )}
      {here ? null : <Travel game={game} star={star} place={null} />}
    </aside>
  );
}

/** Skips the flight. Says why when it cannot. */
function Travel({ game, star, place }: { game: Game; star: StarRef | null; place: string | null }) {
  const why = game.travelBlock(star);
  const here = !star && !!place && game.port?.id === place && !!game.craft.landed;
  return (
    <button
      type="button"
      className="act quick"
      disabled={!!why || here}
      onClick={() => void game.fastTravel(star, place)}
    >
      {here ? 'You are here' : (why ?? 'Fast travel')}
    </button>
  );
}

function PlaceInfo({
  game,
  map,
  nav,
  onClose,
}: {
  game: Game;
  map: StarMap;
  nav: NavPoint;
  onClose: () => void;
}) {
  const d = map.distance(nav);
  const b = nav.kind === 'body' ? nav.body : null;
  const station = map.system.stations.find((s) => s.id === nav.key);
  const town = nav.body?.settlements.find((s) => s.id === nav.key);
  const star = nav.kind === 'star' ? map.system.stars[0]! : null;
  const course = nav.body?.courses.find((c) => c.id === nav.key);
  return (
    <aside className="mapinfo">
      <h3>{nav.name}</h3>
      <p>
        {b
          ? b.blurb || KINDS[b.kind]
          : station
            ? `${ECONOMY_NAMES[station.economy]} station${station.body ? ` over ${station.body.name}` : ''}. Fly in, or call the autoland within 9 km.`
            : town
              ? `${ECONOMY_NAMES[town.economy]} settlement on ${nav.body!.name}, with a pad and a market.`
              : star
                ? 'Keep your distance. The hull cooks well before you reach it.'
                : course
                  ? `${course.kind === 'cave' ? 'Cave' : 'Canyon'} run on ${nav.body!.name}. Fly the gates against the clock. Medals pay, and a wreck here costs nothing.`
                  : 'Loose rock, rich in ore. Bring a mining laser and an eye for raiders.'}
      </p>
      <table>
        <tbody>
          {d === null ? null : <Fact name="Distance" value={formatDistance(d)} />}
          {b ? (
            <>
              <Fact name="Type" value={KINDS[b.kind]!} />
              <Fact name="Radius" value={formatDistance(b.radius)} />
              <Fact name="Gravity" value={`${(b.gravity / 9.80665).toFixed(2)} g`} />
              <Fact name="Temperature" value={`${Math.round(b.temperature - 273.15)} °C`} />
              <Fact name="Air" value={b.atmosphere ? 'Yes' : 'None'} />
              <Fact name="Landing" value={b.landable ? 'Anywhere' : 'No surface'} />
            </>
          ) : null}
          {star ? (
            <Fact name="Temperature" value={`${star.teff.toLocaleString('en-US')} K`} />
          ) : null}
          {star ? <Fact name="Radius" value={formatDistance(star.radius)} /> : null}
          {course ? <CourseFacts game={game} course={course} /> : null}
        </tbody>
      </table>
      {d === null ? (
        <button
          type="button"
          className="act"
          disabled={game.jumpCost(map.system.star) > game.ship.fuel}
          onClick={() => {
            game.plot(map.system.star);
            onClose();
          }}
        >
          Plot jump to {map.system.star.name}
        </button>
      ) : (
        <button
          type="button"
          className="act"
          onClick={() => {
            game.setNav(nav.key);
            onClose();
          }}
        >
          Set course
        </button>
      )}
      <Travel game={game} star={d === null ? map.system.star : null} place={nav.key} />
    </aside>
  );
}

function CourseFacts({ game, course }: { game: Game; course: CourseSpec }) {
  const best = courseBests(course.id);
  const medal = game.profile.medals?.[course.id] ?? 0;
  return (
    <>
      <Fact name="Length" value={formatDistance(course.length)} />
      {SHIP_IDS.map((id) =>
        best[id] ? (
          <Fact key={id} name={`Best, ${SHIPS[id].name}`} value={formatClock(best[id].time)} />
        ) : null,
      )}
      <Fact name="Medal" value={MEDAL_NAMES[medal] || 'None yet'} />
    </>
  );
}

function Fact({ name, value }: { name: string; value: string | number }) {
  return (
    <tr>
      <td>{name}</td>
      <td className="num">{value}</td>
    </tr>
  );
}
