/**
 * Two whole games without pictures: real gameplay rules, real creatures on the host and their
 * mirror on the guest, joined by the real party code over the loopback transport.
 */
import * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import type { GameContext } from '../../src/core/types';
import { SharedRun } from '../../src/coop/run';
import { CreatureMirror } from '../../src/creatures/mirror';
import { CreatureSystem, type CreatureHost, type HeroTarget } from '../../src/creatures/system';
import type { IncomingEvent } from '../../src/net';
import { harness } from '../gameplay/fakes';
import { Sim, type Player } from '../net/sim';

class Game {
  readonly h = harness();
  readonly run: SharedRun;
  readonly system: CreatureSystem;
  readonly mirror: CreatureMirror;
  readonly seen: string[] = [];
  constructor(readonly player: Player) {
    const { ctx } = this.h;
    this.run = new SharedRun(ctx, player.party);
    (ctx as { coop: unknown }).coop = this.run;
    (ctx.player as unknown as { revive(): void }).revive = () => this.seen.push('revive');
    (ctx.player as unknown as { state: string }).state = 'idle';
    const { party } = player;
    const self = this.run.self;
    const others = (): HeroTarget[] => this.run.heroes.map((m) => ({ slot: m.slot, position: m.position, velocity: m.velocity, sprinting: false, down: m.down, light: 0 }));
    const host: CreatureHost = {
      slot: self, keepIds: true, seed: 1,
      get others() { return others(); },
      get now() { return ctx.clock.now; },
      heroPosition: ctx.player.position, heroVelocity: ctx.player.velocity, heroSprinting: false, heroInvulnerable: false,
      get heroDown() { return ctx.gameplay.run?.down ?? true; },
      minZ: 0, maxZ: 2000, halfWidth: 55,
      heightAt: () => 0, waterDepthAt: () => 0, pathCenterX: () => 0, resolveCollision: () => false,
      damage: (amount, kind, from) => void this.h.gameplay.damagePlayer(amount, kind, from),
      impulse() {}, particles() {}, shake() {},
      emit: (type, c, damage, by = 0) => {
        this.seen.push(type);
        if (type === 'died') ctx.events.emit('creature:died', { kind: c.kind, position: c.position.clone(), by });
        if (!this.run.host) return;
        const { x, z } = c.position;
        if (type === 'spawned') party.sendHost('creatureSpawned', { id: c.id, kind: c.kind, x, z, heading: c.heading, maxHealth: c.maxHealth, boss: c.boss, difficulty: c.difficulty });
        else if (type === 'hit') party.sendHost('creatureHit', { id: c.id, damage: Math.round(damage), by, health: Math.ceil(c.health) });
        else if (type === 'died') party.sendHost('creatureDied', { id: c.id, kind: c.kind, by, x, z });
      },
      struck: (c, a) => party.sendHost('creatureStrike', { id: c.id, attack: a.id, time: party.time, x: c.position.x, z: c.position.z, heading: c.heading, aimX: c.aimX, aimZ: c.aimZ }),
      gone: (c) => party.sendHost('creatureGone', { id: c.id }),
    };
    this.system = new CreatureSystem(host);
    this.mirror = new CreatureMirror(this.system, host, () => 0.3);
    party.onEvent((e) => this.receive(e));
    this.h.gameplay.startRun(this.h.gameplay.createRunPlan('route1', { seed: 4242 }), 'tara');
    // Only what a test lets loose.
    (ctx.creatures as unknown as { spawn: unknown }).spawn = () => null;
  }
  private receive(e: IncomingEvent): void {
    if (!this.run.host) this.mirror.receive(e, this.player.party);
    else if (e.type === 'strike') this.system.strikeIds(e.data.targets, e.data.damage, 0, 1, e.from);
    this.h.gameplay.receive?.(e);
  }
  place(x: number, z: number): void {
    this.h.ctx.player.position.set(x, 0, z);
  }
  frame(dt: number): void {
    const { ctx } = this.h;
    this.run.refresh();
    this.h.step(dt, dt);
    if (this.run.host) {
      this.system.update(dt);
      (this.player.party as unknown as { publish(l: unknown): void }).publish(this.system.live);
    } else this.mirror.update(dt, this.player.party.creatures);
    const p = ctx.player.position;
    Object.assign(this.player.hero, { x: p.x, y: 0, z: p.z, vx: 0, vz: 0, state: 'idle', down: ctx.gameplay.run?.down === true, health: ctx.vitals.health / ctx.vitals.maxHealth });
  }
  get health(): number {
    return this.h.ctx.vitals.health;
  }
  get down(): boolean {
    return this.h.ctx.gameplay.run?.down === true;
  }
}

describe('two games, one mountain', () => {
  let sim: Sim;
  let host: Game;
  let guest: Game;
  const until = (done: () => boolean, limit = 20) => {
    for (let t = 0; t < limit; t += 1 / 30) {
      sim.run(1 / 30, 30);
      if (done()) return true;
    }
    return false;
  };
  beforeEach(() => {
    sim = new Sim({});
    const a = sim.add('host');
    const b = sim.add('guest');
    sim.startRun();
    host = new Game(a);
    guest = new Game(b);
    expect([host.run.self, guest.run.self]).toEqual([0, 1]);
    host.place(-8, 30);
    guest.place(8, 30);
    sim.onFrame = () => {
      host.frame(1 / 30);
      guest.frame(1 / 30);
    };
    (sim as unknown as { creatures: unknown }).creatures = host.system.live;
    sim.run(1, 30);
  });
  const spawn = (x: number, z: number) => host.system.spawn('wolf', new THREE.Vector3(x, 0, z), 0.3, false);

  it('the host lets a wolf loose on the guest, and only the guest is hurt, in their own game', () => {
    const wolf = spawn(8, 36);
    expect(until(() => guest.health < 100)).toBe(true);
    expect(host.health).toBe(100);
    const copy = guest.system.live.find((c) => c.id === wolf.id);
    expect(copy?.kind).toBe('wolf');
    expect(copy!.position.distanceTo(wolf.position)).toBeLessThan(3);
  });

  it("the guest's axe counts on the host, and the kill is the guest's", () => {
    const wolf = spawn(8, 32);
    until(() => guest.system.live.length > 0);
    const dir = new THREE.Vector3(0, 0, 1);
    for (let i = 0; i < 20 && wolf.health > 0; i++) {
      guest.h.ctx.vitals.health = 100;
      const copy = guest.system.live[0];
      if (copy) {
        dir.subVectors(copy.position, guest.h.ctx.player.position).setY(0).normalize();
        guest.mirror.strike(guest.player.party, guest.h.ctx.player.position, dir, 3, 2, 20);
      }
      sim.run(0.5, 30);
    }
    expect(wolf.health).toBe(0);
    until(() => guest.seen.includes('died'), 3);
    expect(guest.h.gameplay.run?.kills).toBe(1);
    expect(host.h.gameplay.run?.kills).toBe(0);
  });

  it('down is not dead: a teammate who stands beside them gets them up', () => {
    guest.h.gameplay.damagePlayer(999, 'fall');
    expect(guest.down).toBe(true);
    expect(guest.h.count('player:died')).toBe(0);
    sim.run(2, 30);
    expect(host.player.party.state.phase).toBe('run');
    expect(guest.down).toBe(true);
    host.place(7, 30);
    expect(until(() => !guest.down, 6)).toBe(true);
    expect(guest.health).toBeCloseTo(40, 0);
    expect(guest.seen).toContain('revive');
    expect(guest.h.count('run:revived')).toBe(1);
  });

  it('everyone down ends the run for everyone', () => {
    guest.h.gameplay.damagePlayer(999, 'fall');
    host.h.gameplay.damagePlayer(999, 'fall');
    expect(until(() => guest.player.results.length > 0 && host.player.results.length > 0, 6)).toBe(true);
    expect(guest.player.results[0].end).toBe('allDown');
    expect(guest.player.results).toEqual(host.player.results);
  });

  it('the summit takes both', () => {
    const { length } = host.h.gameplay.run!.plan;
    guest.place(0, length - 1);
    sim.run(2, 30);
    expect(host.player.results).toHaveLength(0);
    host.place(1, length - 1);
    expect(until(() => guest.player.results.length > 0, 5)).toBe(true);
    expect(guest.player.results[0].end).toBe('summit');
  });

  it('stages follow the first of the party, on both machines', () => {
    guest.place(0, host.h.gameplay.run!.plan.stages[0].zEnd + 2);
    expect(until(() => guest.h.gameplay.run!.stageIndex === 1, 3)).toBe(true);
    expect(host.h.gameplay.run!.stageIndex).toBe(1);
  });
});
