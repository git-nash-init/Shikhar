/**
 * Debug view, loaded only with ?rigtest in the address:
 *   ?rigtest=walk&who=tara,dorje&view=front|side|back|quarter&dist=4&t=1.2&look=1.0
 *   ?rigtest=faces&who=tara        all ten expressions side by side
 *   &expr=joy  one expression, &gaze=1 look at the camera, &fov=20 lens, &talk=1 speaking
 *   ?rigtest=gait:7,die:1&who=tara,tara  one pose for each figure
 *   ?rigtest=dance&strip=8&from=0&to=3.6   one figure after another through a gesture (also snowball), with the ball
 * Lines figures up on flat ground in one pose. Never part of the normal game.
 */
import * as THREE from 'three';
import { lerp } from '../core/noise';
import type { ExpressionId, GameContext, PlayerApi } from '../core/types';
import { DogRig } from './dogRig';
import { EXPRESSIONS } from './expression';
import { FigureMaterials, gradeFor, type Grade, type Role } from './figure';
import { outfitOf } from './outfit';
import { HumanRig, type HumanClip } from './humanRig';
import { Snowball } from './snowball';

export function startRigTest(ctx: GameContext, player: PlayerApi, materials: FigureMaterials): void {
  const params = new URLSearchParams(location.search);
  const pose = params.get('rigtest') || 'idle';
  const faces = pose === 'faces';
  const poses = pose.split(',');
  let who = (params.get('who') || 'tara,dorje,kabir,meher,pema,tenzin,sheru').split(',');
  const some = EXPRESSIONS.filter((_, i) => !params.has('half') || (i < 5) === (params.get('half') === '0'));
  if (faces) who = some.map(() => who[0]);
  // A strip: the same climber at even steps of a gesture.
  const strip = Number(params.get('strip') || 0);
  if (strip) who = Array.from({ length: strip }, () => who[0]);
  const since = (i: number) => lerp(Number(params.get('from') || 0), Number(params.get('to') || 3.6), i / Math.max(1, strip - 1));
  const view = params.get('view') || 'front';
  const dist = Number(params.get('dist') || 5);
  const look = Number(params.get('look') || 0.95);
  const eye = new THREE.Vector3(0, look, dist);
  const freeze = params.has('t') ? Number(params.get('t')) : null;
  // &role=hero|close|company|dog picks the build used in the game; &detail= an unlimited one.
  // &wear=jacket.glacier,pack.rust,hat.sky dresses the climbers from the wardrobe.
  const wear = (params.get('wear') || '').split(',').map((piece) => piece || undefined);
  const gradeOf = (id: string): Grade => params.has('detail')
    ? { detail: Number(params.get('detail')), fit: { triangles: 1e6, shadow: 5000, influences: 4 } }
    : gradeFor(ctx, (params.get('role') as Role | null) ?? (faces ? 'close' : id === 'sheru' ? 'dog' : id === 'pema' || id === 'tenzin' ? 'company' : 'hero'));
  const stage = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.CircleGeometry(12, 32).rotateX(-Math.PI / 2), ctx.render.materials.standard({ color: 0x8d9a86, roughness: 0.96 }));
  floor.receiveShadow = true;
  stage.add(floor);
  stage.position.set(0, 60, 0);
  stage.rotation.y = Math.PI;
  const report: Record<string, number> = {};
  const rigs = who.map((id, i) => {
    const rig = id === 'sheru' ? new DogRig(materials, gradeOf(id)) : new HumanRig(id as 'tara', materials, gradeOf(id), params.has('gear') ? 'axe' : 'none', outfitOf({ progress: { equipped: { jacket: wear[0], pack: wear[1], hat: wear[2] } } as never }));
    const gap = Number(params.get('gap') || (faces ? 0.42 : 0.95));
    rig.object.position.x = (strip ? 1 : -1) * (i - (who.length - 1) / 2) * gap;
    rig.object.rotation.y = view === 'side' ? Math.PI / 2 : view === 'back' ? Math.PI : view === 'quarter' ? 0.55 : 0;
    report[id] = rig.triangles;
    stage.add(rig.object);
    const [main, k] = (poses[i % poses.length]).split(':');
    if (rig instanceof HumanRig) {
      const clips = ['air', 'slide', 'roll', 'scramble', 'gait', 'die', 'rise', 'cheer'];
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
    if (rig instanceof HumanRig && (main === 'dance' || main === 'snowball')) {
      rig.calm = params.has('calm');
      rig.setClip(main, 0.25);
      if (strip) {
        rig.setExpression('joy', 0.9);
        const ball = new Snowball(ctx, () => 60);
        ball.enter(ctx.render.scene);
        ctx.render.scene.add(stage);
        stage.updateMatrixWorld(true);
        // The ball asks for the way the climber faces in the world; the stage is turned round.
        const facing = rig.object.rotation.y;
        const world = new THREE.Object3D();
        rig.object.getWorldPosition(world.position);
        world.rotation.y = facing + Math.PI;
        rig.anchor = world;
        for (let s = 0; s < since(i); s += 1 / 60) {
          rig.update(1 / 60);
          ball.update(rig, 1 / 60);
        }
        return rig;
      }
    }
    const expression = faces ? some[i] : (params.get('expr') as ExpressionId | null);
    if (expression) rig.setExpression(expression);
    if (params.has('gaze')) rig.setGaze(eye);
    if (params.has('talk') && rig instanceof HumanRig) rig.speaking = true;
    for (const key of ['weak', 'effort', 'brace', 'warm'] as const) if (params.has(key) && rig instanceof HumanRig) rig[key] = Number(params.get(key));
    if (freeze !== null) for (let s = 0; s < freeze; s += 1 / 60) rig.update(1 / 60);
    return rig;
  });
  ctx.render.scene.add(stage);
  document.getElementById('ui')?.remove();
  (window as unknown as { __rigs: unknown }).__rigs = report;
  player.update = (dt) => {
    if (freeze === null && !strip) for (const rig of rigs) rig.update(dt);
    const camera = ctx.render.camera;
    camera.fov = Number(params.get('fov') || 40);
    camera.position.set(0, 60 + look + dist * Number(params.get('rise') || 0.12), -dist);
    // Rigs measure from their own object; the stage turns them round.
    eye.set(0, look, dist);
    camera.lookAt(0, 60 + look, 0);
    camera.updateProjectionMatrix();
  };
}
