/**
 * PLACEHOLDER hero: a capsule that walks on the terrain with a follow camera.
 * The player owner replaces the internals (rigged characters, animation,
 * climbing, dodge, camera) while keeping `createPlayer` and the PlayerApi contract.
 */
import * as THREE from 'three';
import { getCharacterDef } from '../core/constants';
import { clamp, damp } from '../core/noise';
import type { CharacterId, CharacterRig, GameContext, NpcId, PlayerApi, PlayerMoveState } from '../core/types';

export function createPlayer(ctx: GameContext): PlayerApi {
  const object = new THREE.Group();
  object.name = 'hero';
  object.visible = false;
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 1.0, 4, 10), new THREE.MeshStandardMaterial({ color: 0xd9482b }));
  body.position.y = 0.85;
  body.castShadow = true;
  object.add(body);

  const position = object.position;
  const velocity = new THREE.Vector3();
  let facing = 0;
  let state: PlayerMoveState = 'idle';
  let grounded = true;
  let control = false;
  let invulnerableUntil = 0;
  let attackUntil = 0;
  let yaw = 0;
  let pitch = 0.35;
  let cameraMode: 'follow' | 'orbit' = 'orbit';
  const orbitTarget = new THREE.Vector3();
  const look = { x: 0, y: 0 };
  const forward = new THREE.Vector3();
  const tmp = new THREE.Vector3();

  const makeRig = (color: number): CharacterRig => {
    const rigObject = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.33, 0.95, 4, 10), new THREE.MeshStandardMaterial({ color }));
    mesh.position.y = 0.8;
    mesh.castShadow = true;
    rigObject.add(mesh);
    return { object: rigObject, play() {}, update() {}, dispose() {} };
  };

  const api: PlayerApi = {
    object,
    position,
    velocity,
    get facing() {
      return facing;
    },
    get state() {
      return state;
    },
    get grounded() {
      return grounded;
    },
    get invulnerable() {
      return ctx.clock.now < invulnerableUntil;
    },
    init() {
      ctx.render.scene.add(object);
      ctx.events.on('player:died', () => api.playDeath());
      ctx.events.on('player:damaged', () => api.playHurt());
    },
    spawn(characterId: CharacterId, at: THREE.Vector3) {
      (body.material as THREE.MeshStandardMaterial).color.set(getCharacterDef(characterId).palette.jacket);
      position.copy(at);
      velocity.set(0, 0, 0);
      facing = 0;
      yaw = 0;
      state = 'idle';
      body.rotation.set(0, 0, 0);
      object.visible = true;
    },
    despawn() {
      object.visible = false;
      control = false;
    },
    setControlEnabled(on) {
      control = on;
    },
    applyImpulse(impulse) {
      velocity.add(impulse);
    },
    playHurt() {},
    playDeath() {
      state = 'dead';
      body.rotation.z = Math.PI / 2;
    },
    revive() {
      state = 'idle';
      body.rotation.z = 0;
      invulnerableUntil = ctx.clock.now + 2;
    },
    setCameraMode(mode, target) {
      cameraMode = mode;
      if (target) orbitTarget.copy(target);
    },
    createRig(id: CharacterId | NpcId) {
      const color = id === 'sheru' ? 0x7a5a3a : id === 'pema' ? 0x8f3f5a : id === 'tenzin' ? 0xa0321e : 0x2f6f8f;
      return makeRig(color);
    },
    update(dt) {
      const camera = ctx.render.camera;
      if (cameraMode === 'orbit') {
        const angle = ctx.clock.now * 0.08;
        camera.position.set(orbitTarget.x + Math.sin(angle) * 14, orbitTarget.y + 5, orbitTarget.z + Math.cos(angle) * 14);
        camera.lookAt(orbitTarget);
        return;
      }
      const input = ctx.input;
      input.consumeLook(look);
      const sensitivity = ctx.save.data.settings.sensitivity * 0.005;
      yaw -= look.x * sensitivity;
      pitch = clamp(pitch + look.y * sensitivity * (ctx.save.data.settings.invertY ? -1 : 1), -0.2, 1.1);

      if (control && state !== 'dead') {
        const sprinting = input.sprint && ctx.vitals.stamina > 1 && (input.moveX !== 0 || input.moveY !== 0);
        const speed = sprinting ? 8 : 5;
        forward.set(Math.sin(yaw), 0, Math.cos(yaw));
        tmp.set(forward.z, 0, -forward.x);
        const moveX = (forward.x * input.moveY - tmp.x * input.moveX) * speed;
        const moveZ = (forward.z * input.moveY - tmp.z * input.moveX) * speed;
        velocity.x = damp(velocity.x, moveX, 12, dt);
        velocity.z = damp(velocity.z, moveZ, 12, dt);
        if (input.consume('jump') && grounded) {
          velocity.y = 7;
          grounded = false;
          ctx.events.emit('player:jump', {});
        }
        if (input.consume('dodge') && grounded && ctx.vitals.stamina >= 15) {
          invulnerableUntil = ctx.clock.now + 0.45;
          velocity.x += Math.sin(facing) * 9;
          velocity.z += Math.cos(facing) * 9;
          ctx.events.emit('player:dodge', {});
        }
        if (input.consume('attack') && ctx.clock.now >= attackUntil) {
          attackUntil = ctx.clock.now + 0.45;
          ctx.events.emit('player:attack', {
            origin: position.clone().setY(position.y + 1),
            direction: new THREE.Vector3(Math.sin(facing), 0, Math.cos(facing)),
            range: 2.4,
            arc: 1.0,
            damage: 20,
          });
        }
        const moving = Math.hypot(velocity.x, velocity.z) > 0.4;
        if (moving) facing = Math.atan2(velocity.x, velocity.z);
        state = !grounded ? (velocity.y > 0 ? 'jump' : 'fall') : ctx.clock.now < attackUntil ? 'attack' : moving ? (sprinting ? 'sprint' : 'walk') : 'idle';
      } else {
        velocity.x = damp(velocity.x, 0, 8, dt);
        velocity.z = damp(velocity.z, 0, 8, dt);
      }

      velocity.y -= 22 * dt;
      position.addScaledVector(velocity, dt);
      const world = ctx.world;
      const centre = world.pathCenterX(position.z);
      position.x = clamp(position.x, centre - world.bounds.halfWidth, centre + world.bounds.halfWidth);
      position.z = clamp(position.z, world.bounds.minZ, world.bounds.maxZ);
      world.resolveCollision(position, 0.4);
      const ground = world.heightAt(position.x, position.z);
      if (position.y <= ground) {
        if (!grounded) ctx.events.emit('player:land', { impact: Math.max(0, -velocity.y) });
        position.y = ground;
        velocity.y = 0;
        grounded = true;
      }
      object.rotation.y = facing;

      const distance = 7;
      const targetY = position.y + 1.5;
      camera.position.set(
        position.x - Math.sin(yaw) * Math.cos(pitch) * distance,
        targetY + Math.sin(pitch) * distance,
        position.z - Math.cos(yaw) * Math.cos(pitch) * distance,
      );
      const floor = world.heightAt(camera.position.x, camera.position.z) + 0.6;
      if (camera.position.y < floor) camera.position.y = floor;
      camera.lookAt(position.x, targetY, position.z);
      ctx.render.setMotionBlur(state === 'sprint' ? 0.6 : 0);
    },
  };
  return api;
}
