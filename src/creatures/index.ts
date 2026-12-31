/**
 * PLACEHOLDER creatures: coloured spheres that chase and bite. The creatures
 * owner replaces the internals (models, animation, behaviours, attacks) while
 * keeping `createCreatures` and the CreaturesApi contract.
 */
import * as THREE from 'three';
import type { CreatureInfo, CreatureKind, CreaturesApi, GameContext } from '../core/types';

interface Creature extends CreatureInfo {
  id: number;
  kind: CreatureKind;
  position: THREE.Vector3;
  health: number;
  maxHealth: number;
  alerted: boolean;
  boss: boolean;
  mesh: THREE.Mesh;
  cooldown: number;
  scaredUntil: number;
}

export function createCreatures(ctx: GameContext): CreaturesApi {
  const root = new THREE.Group();
  root.name = 'creatures';
  const creatures: Creature[] = [];
  const geometry = new THREE.SphereGeometry(0.6, 12, 8);
  let nextId = 1;
  const toPlayer = new THREE.Vector3();

  const remove = (creature: Creature) => {
    root.remove(creature.mesh);
    (creature.mesh.material as THREE.Material).dispose();
    const index = creatures.indexOf(creature);
    if (index >= 0) creatures.splice(index, 1);
  };

  const api: CreaturesApi = {
    init() {
      ctx.render.scene.add(root);
    },
    spawn(kind, at, opts) {
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: kind === 'wraith' ? 0x9fd8ff : 0x7a2a22 }));
      mesh.castShadow = true;
      const maxHealth = opts?.boss ? 200 : 40;
      const creature: Creature = {
        id: nextId++,
        kind,
        position: mesh.position,
        health: maxHealth,
        maxHealth,
        alerted: false,
        boss: opts?.boss === true,
        mesh,
        cooldown: 0,
        scaredUntil: 0,
      };
      mesh.position.copy(at);
      mesh.position.y += 0.6;
      root.add(mesh);
      creatures.push(creature);
      ctx.events.emit('creature:spawned', { kind, position: mesh.position });
      return creature;
    },
    list: () => creatures,
    damageInArc(origin, direction, range, arc, damage) {
      let hits = 0;
      for (const creature of [...creatures]) {
        toPlayer.subVectors(creature.position, origin);
        toPlayer.y = 0;
        const distance = toPlayer.length();
        if (distance > range + 0.6) continue;
        if (distance > 0.01 && toPlayer.normalize().dot(direction) < Math.cos(arc)) continue;
        creature.health -= damage;
        hits++;
        ctx.events.emit('creature:hit', { kind: creature.kind, position: creature.position, damage });
        if (creature.health <= 0) {
          ctx.events.emit('creature:died', { kind: creature.kind, position: creature.position.clone() });
          remove(creature);
        }
      }
      return hits;
    },
    scare(at, radius, seconds) {
      for (const creature of creatures) {
        if (!creature.boss && creature.position.distanceTo(at) <= radius) creature.scaredUntil = ctx.clock.now + seconds;
      }
    },
    setLantern() {},
    clear() {
      for (const creature of [...creatures]) remove(creature);
    },
    update(dt) {
      if (ctx.flow.state !== 'run') return;
      const player = ctx.player.position;
      for (const creature of creatures) {
        toPlayer.subVectors(player, creature.position);
        toPlayer.y = 0;
        const distance = toPlayer.length();
        const scared = ctx.clock.now < creature.scaredUntil;
        if (!creature.alerted && distance < 26) {
          creature.alerted = true;
          ctx.events.emit('creature:alert', { kind: creature.kind, position: creature.position });
        }
        if (!creature.alerted) continue;
        if (distance > 1.6 || scared) {
          toPlayer.normalize().multiplyScalar((scared ? -4 : 4.2) * dt);
          creature.position.add(toPlayer);
          creature.position.y = ctx.world.heightAt(creature.position.x, creature.position.z) + 0.6;
        }
        creature.cooldown -= dt;
        if (!scared && distance <= 1.8 && creature.cooldown <= 0) {
          creature.cooldown = 1.4;
          ctx.events.emit('creature:attack', { kind: creature.kind, position: creature.position });
          ctx.gameplay.damagePlayer(8, creature.kind, creature.position);
        }
      }
    },
  };
  return api;
}
