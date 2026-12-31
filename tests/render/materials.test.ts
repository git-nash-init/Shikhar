import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createMaterialSystem } from '../../src/render/materials';
import { WaterSystem } from '../../src/render/water';

const make = () => createMaterialSystem({ value: null as unknown as THREE.DataArrayTexture }, { color: { value: null }, data: { value: null } });

describe('material library', () => {
  it('returns a fresh plain material for standard()', () => {
    const { library } = make();
    const a = library.standard({ color: 0xff0000 });
    const b = library.standard({ color: 0xff0000 });
    expect(a).not.toBe(b);
    expect(a).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(Object.hasOwn(a, 'onBeforeCompile')).toBe(false);
  });
  it('shares the others and survives a module disposing them', () => {
    const system = make();
    const rock = system.library.rock();
    expect(system.library.rock()).toBe(rock);
    expect(system.library.foliage(0xffffff)).toBe(system.library.foliage(0xffffff));
    const gone = vi.fn();
    rock.addEventListener('dispose', gone);
    rock.dispose();
    expect(gone).not.toHaveBeenCalled();
    system.dispose();
    expect(gone).toHaveBeenCalledTimes(1);
  });
  it('finds every shader chunk it patches in this version of three', () => {
    const { library } = make();
    const { vertexShader, fragmentShader } = THREE.ShaderLib.standard;
    for (const material of [library.terrain(), library.foliage(), library.cloth(), library.snow()]) {
      const shader = { uniforms: {}, vertexShader, fragmentShader };
      material.onBeforeCompile(shader as never, null as never);
      expect(shader.vertexShader).toContain('vTint = color.rgb');
      expect(shader.vertexShader).toContain('vColor.rgb = vec3( 1.0 )');
      expect(shader.vertexShader).toContain('#include <skinning_vertex>');
      for (const part of ['float skRough', 'normal = skBendNormal', 'skAo * skAo', 'skKeyDir()']) expect(shader.fragmentShader).toContain(part);
    }
  });
});

describe('water', () => {
  it('leaves a sloping river where the world put it', () => {
    const water = new WaterSystem(make(), () => 10);
    const geometry = new THREE.PlaneGeometry(4, 40, 2, 20);
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(0, 12, 0);
    const mesh = water.create({ geometry, level: 14, kind: 'river' });
    expect(mesh.position.y).toBe(0);
    mesh.geometry.computeBoundingBox();
    expect(mesh.geometry.boundingBox!.max.y).toBeCloseTo(12);
    expect(mesh.geometry.getAttribute('waterInfo').getX(0)).toBeCloseTo(2);
  });
});
