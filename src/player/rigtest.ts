/**
 * Debug view, loaded only with ?rigtest in the address:
 *   ?rigtest=walk&who=tara,dorje&view=front|side|back|quarter&dist=4&t=1.2&look=1.0
 * Lines figures up on flat ground in one pose. Never part of the normal game.
 */
import * as THREE from 'three';
import type { GameContext, PlayerApi } from '../core/types';
import { DogRig } from './dogRig';
import { FigureMaterials, detailFor } from './figure';
import { HumanRig, type HumanClip } from './humanRig';

export function startRigTest(ctx: GameContext, player: PlayerApi, materials: FigureMaterials): void {
  const params = new URLSearchParams(location.search);
  const pose = params.get('rigtest') || 'idle';
  const who = (params.get('who') || 'tara,dorje,kabir,meher,pema,tenzin,sheru').split(',');
  const view = params.get('view') || 'front';
  const dist = Number(params.get('dist') || 5);
  const look = Number(params.get('look') || 0.95);
  const freeze = params.has('t') ? Number(params.get('t')) : null;
  const detail = detailFor(ctx, who.length < 5);
  const stage = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.CircleGeometry(12, 32).rotateX(-Math.PI / 2), ctx.render.materials.standard({ color: 0x8d9a86, roughness: 0.96 }));
  floor.receiveShadow = true;
  stage.add(floor);
  stage.position.set(0, 60, 0);
  stage.rotation.y = Math.PI;
  const report: Record<string, number> = {};
  const rigs = who.map((id, i) => {
    const rig = id === 'sheru' ? new DogRig(materials, detail) : new HumanRig(id as 'tara', materials, detail, params.has('gear') ? 'axe' : 'none');
    const gap = Number(params.get('gap') || 0.95);
    rig.object.position.x = -(i - (who.length - 1) / 2) * gap;
    rig.object.rotation.y = view === 'side' ? Math.PI / 2 : view === 'back' ? Math.PI : view === 'quarter' ? 0.6 : 0;
    report[id] = rig.triangles;
    stage.add(rig.object);
    const [main, k] = pose.split(':');
    if (rig instanceof HumanRig) {
      const clips = ['air', 'slide', 'roll', 'scramble', 'gait', 'die'];
      if (clips.includes(main)) {
        rig.setClip(main as HumanClip, 0.01);
        if (main === 'gait' || main === 'scramble') rig.speed = Number(k ?? 4.8);
        else if (main === 'air') rig.verticalSpeed = Number(k ?? 4);
        else rig.progress = Number(k ?? 1);
      } else if (main === 'strike') rig.strike = Number(k ?? 0.2);
      else if (main === 'cold') rig.cold = 1;
      else if (main === 'lantern') rig.lantern = 1;
      else rig.play(main as 'idle');
    } else {
      rig.play((['idle', 'walk', 'run', 'sit', 'talk', 'wave', 'attack', 'hurt', 'die'].includes(main) ? main : 'idle') as 'idle');
      if (main === 'gait') {
        rig.setClip('gait');
        rig.speed = Number(k ?? 4);
      }
    }
    if (freeze !== null) for (let s = 0; s < freeze; s += 1 / 60) rig.update(1 / 60);
    return rig;
  });
  ctx.render.scene.add(stage);
  document.getElementById('ui')?.remove();
  (window as unknown as { __rigs: unknown }).__rigs = report;
  player.update = (dt) => {
    if (freeze === null) for (const rig of rigs) rig.update(dt);
    const camera = ctx.render.camera;
    camera.fov = 40;
    camera.position.set(0, 60 + look + dist * 0.12, -dist);
    camera.lookAt(0, 60 + look, 0);
    camera.updateProjectionMatrix();
  };
}
