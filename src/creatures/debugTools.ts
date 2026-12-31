/**
 * Development helpers, loaded only when the address asks for them:
 *   ?creaturetest=1                the eight kinds in a row in front of the hero, idle
 *   ?creaturetest=windup           also: walk, run, strike, alert, recover, dead; windup:slam names the attack
 *   ?creatureattack=yeti:slam      one creature that keeps repeating that attack ("boss" may be added: yeti:slam:boss)
 * In the console, window.__creatures offers lineup(pose), attack(kind, id, boss, distance) and freeze(pose).
 */
import * as THREE from 'three';
import type { CreatureKind, GameContext } from '../core/types';
import type { Creature, StateName } from './creature';
import type { CreatureSystem } from './system';

const ORDER: CreatureKind[] = ['yeti', 'bear', 'wolf', 'crawler', 'leopard', 'wraith', 'yak', 'guardian'];

export function installCreatureTools(ctx: GameContext, system: CreatureSystem): void {
  const params = new URLSearchParams(location.search);

  const place = (kind: CreatureKind, dx: number, dz: number, boss = false): Creature => {
    const p = ctx.player.position;
    return system.spawn(kind, new THREE.Vector3(p.x + dx, 0, p.z + dz), 0, boss);
  };

  const pose = (c: Creature, full: string) => {
    const [name, attackId] = full.split(':');
    c.hold = true;
    c.wantSpeed = 0;
    c.speed = 0;
    c.lift = 0;
    c.alerted = name !== 'idle';
    const attacks = Object.values(c.def.attacks);
    const set = (state: StateName, span: number, at: number) => {
      c.setState(state, span);
      c.stateTime = span * at;
    };
    if (name === 'windup' || name === 'strike') {
      const def = c.def.attacks[attackId ?? ''] ?? attacks[0];
      c.attack = def;
      c.attackSeq = 1;
      const reach = def.leap * 0.6;
      c.aimX = c.position.x + Math.sin(c.heading) * reach;
      c.aimZ = c.position.z + Math.cos(c.heading) * reach;
      if (name === 'windup') set('windup', def.windup, 0.75);
      else set(def.travel > 0.2 ? 'travel' : 'active', Math.max(0.2, def.travel), 0.6);
      if (name === 'strike') c.lift = def.hop * 0.9;
    } else {
      c.attack = null;
      if (name === 'walk' || name === 'run') {
        c.setState(name === 'walk' ? 'patrol' : 'chase');
        c.speed = name === 'walk' ? c.def.walk : c.def.run;
      } else if (name === 'alert') set(c.kind === 'bear' ? 'warn' : c.kind === 'guardian' ? 'waking' : 'alert', 1.4, 0.7);
      else if (name === 'recover') set('recover', 1.4, 0.4);
      else if (name === 'dead') set('dead', 1.5, 0.5);
      else c.setState(c.kind === 'guardian' ? 'dormant' : 'idle');
    }
  };

  const lineup = (name = 'idle', turn = 0.5) => {
    system.clear();
    ORDER.forEach((kind, i) => {
      const c = place(kind, -(i - 3.5) * 2.5, 7.5 + Math.abs(i - 3.5) * -0.3);
      c.heading = Math.PI + turn;
      pose(c, name);
    });
  };

  const attack = (kind: CreatureKind, id?: string, boss = false, distance?: number): Creature => {
    system.clear();
    const c = place(kind, 0, 6, boss);
    const chosen = id ? c.def.attacks[id] : Object.values(c.def.attacks)[0];
    const d = distance ?? Math.max(2, chosen.minRange + 1, Math.min(chosen.maxRange * 0.75, 12));
    c.position.z = ctx.player.position.z + d;
    c.home.copy(c.position);
    c.heading = Math.PI;
    c.toHeroX = 0;
    c.toHeroZ = -1;
    c.distance = d;
    c.alerted = true;
    c.noticed = true;
    if (kind === 'yak') system.scare(new THREE.Vector3(ctx.player.position.x, 0, ctx.player.position.z), 60, 5);
    else system.beginAttack(c, chosen);
    return c;
  };

  (window as unknown as { __creatures: unknown }).__creatures = {
    system,
    lineup,
    attack,
    freeze(name: string) {
      for (const c of system.live) pose(c, name);
    },
  };

  let repeat: { kind: CreatureKind; id: string; boss: boolean } | null = null;
  ctx.events.on('run:started', () => {
    // After the spawn director has placed its own.
    queueMicrotask(() => {
      const test = params.get('creaturetest');
      const wanted = params.get('creatureattack');
      if (test) lineup(test === '1' ? 'idle' : test);
      else if (wanted) {
        const [kind, id, boss] = wanted.split(':');
        repeat = { kind: kind as CreatureKind, id, boss: boss === 'boss' };
        attack(repeat.kind, repeat.id, repeat.boss);
      }
    });
  });
  setInterval(() => {
    if (repeat && ctx.flow.state === 'run') attack(repeat.kind, repeat.id, repeat.boss);
  }, 4000);
}
