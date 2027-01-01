/**
 * Creatures on a guest's machine. The host decides everything; here each of them is an ordinary
 * `Creature` that is moved by what the host says instead of by its own head, so that bodies, marks,
 * sounds and the map need not know the difference. Only two things are worked out here: how it
 * looks, and whether a blow or a yak meets the hero in front of this screen.
 */
import * as THREE from 'three';
import type { CreatureView, HostEventMap, IncomingEvent, PartyApi, Slot } from '../net';
import { Creature, type StateName } from './creature';
import type { CreatureHost, CreatureSystem } from './system';

interface Facts {
  difficulty: number;
  boss: boolean;
}

export class CreatureMirror {
  private readonly facts = new Map<number, Facts>();
  private readonly byId = new Map<number, Creature>();
  private readonly at = new THREE.Vector3();
  private stamp = 0;
  private readonly seen = new Map<number, number>();

  constructor(private readonly system: CreatureSystem, private readonly host: CreatureHost, private readonly guess: (z: number) => number) {}

  clear(): void {
    this.facts.clear();
    this.byId.clear();
    this.seen.clear();
  }

  /** The axe reached these. They flinch at once; what it cost them is the host's to say. */
  strike(party: PartyApi, origin: THREE.Vector3, direction: THREE.Vector3, range: number, arc: number, damage: number): number {
    const targets: number[] = [];
    let dir = 0;
    const hits = this.system.inReach(origin, direction, range, arc, (c, dx, dz) => {
      targets.push(c.id);
      dir = Math.atan2(dx, dz);
      this.system.showHit(c, dx, dz);
      this.host.emit('hit', c, damage, this.host.slot);
    });
    if (hits > 0) party.send('strike', { targets, damage: Math.round(damage), dir });
    return hits;
  }

  receive(event: IncomingEvent, party: PartyApi): void {
    const self: Slot = party.state.self;
    switch (event.type) {
      case 'creatureSpawned':
        this.facts.set(event.data.id, { difficulty: event.data.difficulty, boss: event.data.boss });
        break;
      case 'creatureHit': {
        const c = this.byId.get(event.data.id);
        if (!c || event.data.by === self) break;
        const dx = Math.sin(c.heading), dz = Math.cos(c.heading);
        this.system.showHit(c, -dx, -dz);
        this.host.emit('hit', c, event.data.damage, event.data.by);
        break;
      }
      case 'creatureDied': {
        const c = this.byId.get(event.data.id);
        this.facts.delete(event.data.id);
        if (!c) break;
        this.byId.delete(event.data.id);
        c.health = 0;
        this.system.kill(c, event.data.by);
        break;
      }
      case 'creatureGone':
        this.facts.delete(event.data.id);
        this.drop(event.data.id);
        break;
      case 'creatureStrike':
        this.land(event.data);
        break;
      case 'projectile':
        this.launch(event.data, party.viewTime);
        break;
    }
  }

  private drop(id: number): void {
    const c = this.byId.get(id);
    if (!c) return;
    this.byId.delete(id);
    c.removed = true;
    const i = this.system.live.indexOf(c);
    if (i >= 0) this.system.live.splice(i, 1);
  }

  /** The same test as the host's, from the same spot, against the own hero. */
  private land(e: HostEventMap['creatureStrike']): void {
    const c = this.byId.get(e.id);
    const def = c?.def.attacks[e.attack];
    if (!c || !def) return;
    c.position.set(e.x, this.system.groundAt(c, e.x, e.z), e.z);
    c.heading = e.heading;
    this.system.land(c, def);
  }

  private launch(e: HostEventMap['projectile'], now: number): void {
    const c = this.byId.get(e.owner);
    if (!c) return;
    const b = this.system.freeBoulder(c);
    if (!b) return;
    b.span = Math.max(0.1, e.span);
    b.t = Math.max(0, Math.min(b.span * 0.9, (now - e.time) / 1000));
    b.x = b.fromX = e.fromX;
    b.y = b.fromY = e.fromY;
    b.z = b.fromZ = e.fromZ;
    b.toX = e.toX;
    b.toY = this.host.heightAt(e.toX, e.toZ);
    b.toZ = e.toZ;
    c.lastAttack = e.attack;
  }

  update(dt: number, views: readonly CreatureView[]): void {
    const hero = this.host.heroPosition;
    this.stamp++;
    for (let i = 0; i < views.length; i++) {
      const v = views[i];
      let c = this.byId.get(v.id);
      const fresh = c === undefined;
      if (c === undefined) {
        const facts = this.facts.get(v.id);
        c = new Creature(v.id, v.kind, this.at.set(v.x, 0, v.z), this.host.seed, facts?.difficulty ?? this.guess(v.z), v.boss);
        this.byId.set(v.id, c);
        this.system.live.push(c);
      }
      this.seen.set(v.id, this.stamp);
      this.follow(c, v, dt, hero);
      if (fresh) this.host.emit('spawned', c, 0);
    }
    const { live } = this.system;
    for (let i = live.length - 1; i >= 0; i--) {
      // Out of everyone's sight for now: the host will speak of it again when it matters.
      if (this.seen.get(live[i].id) !== this.stamp) {
        this.seen.delete(live[i].id);
        this.drop(live[i].id);
      }
    }
    this.system.fade(dt);
  }

  private follow(c: Creature, v: CreatureView, dt: number, hero: THREE.Vector3): void {
    c.position.set(v.x, this.system.groundAt(c, v.x, v.z), v.z);
    c.heading = v.heading;
    c.speed = v.speed;
    c.lift = v.lift;
    c.age += dt;
    c.flash = Math.max(0, c.flash - dt * 5);
    c.special = Math.max(0, c.special - dt);
    const entered = c.state !== v.state || v.stateTime + 0.05 < c.stateTime;
    c.state = v.state as StateName;
    c.stateTime = v.stateTime;
    c.stateSpan = v.stateSpan;
    c.attack = v.attack ? (c.def.attacks[v.attack] ?? null) : null;
    c.aimX = v.aimX;
    c.aimZ = v.aimZ;
    c.maxHealth = v.maxHealth;
    c.health = Math.max(1, v.health);
    c.enraged = v.enraged;
    c.phase = Math.min(2, v.phase) as 0 | 1 | 2;
    c.target = v.target;
    c.driven = c.state === 'stampede' && c.speed > c.def.run * 1.2;
    const dx = hero.x - v.x, dz = hero.z - v.z;
    const d = Math.hypot(dx, dz);
    c.distance = c.viewDistance = d;
    if (d > 1e-4) {
      c.toHeroX = dx / d;
      c.toHeroZ = dz / d;
    }
    c.alerted = v.alerted;
    if ((v.alerted || v.state === 'warn') && !c.noticed) {
      c.noticed = true;
      this.host.emit('alert', c, 0);
    }
    if (entered && c.state === 'windup') {
      c.attackSeq++;
      if (c.attack) c.lastAttack = c.attack.id;
      this.host.emit('attack', c, 0);
    }
    if (c.state === 'stampede') this.system.trample(c);
  }
}
