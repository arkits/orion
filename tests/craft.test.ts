import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Craft, idleControls } from '../src/game/craft.ts';
import type { ShipModel } from '../src/game/ship-model.ts';
import { SHIPS } from '../src/game/data.ts';

const DOWN = new Vector3(0, -1, 0);
const DT = 1 / 60;

const fly = () => {
  const s = SHIPS.mintaka;
  const craft = new Craft({ radius: 9 } as ShipModel, { ...s }, s.hull, s.shield, s.recharge);
  const controls = idleControls();
  const run = (seconds: number, each?: () => void) => {
    for (let t = 0; t < seconds; t += DT) {
      craft.step(controls, DT, 3e5, 0, DOWN, 0);
      craft.pos.addScaledVector(craft.vel, DT);
      each?.();
    }
  };
  return { craft, controls, run };
};

describe('boost', () => {
  it('held past empty goes out once and stays out', () => {
    const { craft, controls, run } = fly();
    controls.throttle = 1;
    controls.boost = true;
    let changes = 0;
    let was = false;
    let worst = 0;
    const last = craft.vel.clone();
    run(40, () => {
      if (craft.boostOn !== was) changes++;
      was = craft.boostOn;
      worst = Math.max(worst, last.sub(craft.vel).length() / DT);
      last.copy(craft.vel);
    });
    expect(changes).toBe(2);
    expect(craft.boostSpent).toBe(true);
    expect(craft.boostCharge).toBe(1);
    // It settles at normal speed, and nothing on the way was a jolt.
    expect(craft.vel.length()).toBeCloseTo(SHIPS.mintaka.speed, 0);
    expect(worst).toBeLessThan(SHIPS.mintaka.accel * 5);
  });

  it('comes back when the key is let go and pressed again', () => {
    const { craft, controls, run } = fly();
    controls.throttle = 1;
    controls.boost = true;
    run(12);
    expect(craft.boostOn).toBe(false);
    controls.boost = false;
    run(3);
    controls.boost = true;
    run(0.5);
    expect(craft.boostOn).toBe(true);
  });
});

describe('cruise', () => {
  it('sheds its speed within a few kilometres', () => {
    const { craft, controls, run } = fly();
    controls.throttle = 1;
    controls.cruise = true;
    craft.cruiseSpeed = 2400;
    craft.vel.set(0, 0, -2400);
    controls.cruise = true;
    run(DT);
    controls.cruise = false;
    controls.throttle = 0;
    const from = craft.pos.clone();
    run(12);
    expect(craft.vel.length()).toBeLessThan(5);
    expect(craft.pos.distanceTo(from)).toBeLessThan(2000);
  });
});
