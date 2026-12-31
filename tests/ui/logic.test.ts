import { describe, expect, it } from 'vitest';
import {
  TUTORIAL_STEPS,
  TutorialProgress,
  backAction,
  difficultyPips,
  formatNumber,
  formatTime,
  joystickVector,
  percent,
  prettifyId,
  projectThreat,
  flashesOnDamage,
  hitAngle,
  wantsThreatMarker,
} from '../../src/ui/logic';
import { UI_STRINGS } from '../../src/ui/strings';

describe('joystick', () => {
  it('is zero inside the dead zone', () => {
    const v = joystickVector(5, -5, 60, 0.14);
    expect(v.x).toBe(0);
    expect(v.y).toBe(0);
    expect(v.knobX).toBeCloseTo(5);
  });
  it('treats up the screen as forward and clamps at the radius', () => {
    const v = joystickVector(0, -200);
    expect(v.y).toBeCloseTo(1);
    expect(v.x).toBe(0);
    expect(v.knobY).toBeCloseTo(-60);
  });
  it('keeps diagonals at unit length', () => {
    const v = joystickVector(300, 300);
    expect(Math.hypot(v.x, v.y)).toBeCloseTo(1);
    expect(v.x).toBeGreaterThan(0);
    expect(v.y).toBeLessThan(0);
  });
  it('handles no movement', () => {
    expect(joystickVector(0, 0)).toEqual({ x: 0, y: 0, knobX: 0, knobY: 0 });
  });
});

describe('threat arrows', () => {
  const insets = { left: 30, right: 30, top: 60, bottom: 80 };
  const place = (x: number, y: number, z: number) => projectThreat(x, y, z, 0.6, 2, 800, 400, insets);
  it('reports a point ahead as on screen', () => {
    const p = place(0, 0, -10);
    expect(p.onScreen).toBe(true);
    expect([p.x, p.y]).toEqual([400, 200]);
  });
  it('pins a point far to the right on the right edge', () => {
    const p = place(100, 0, -10);
    expect(p.onScreen).toBe(false);
    expect(p.x).toBeCloseTo(770);
    expect(p.angle).toBeCloseTo(0);
  });
  it('points down for something directly behind', () => {
    const p = place(0, 0, 10);
    expect(p.onScreen).toBe(false);
    expect(p.y).toBeCloseTo(320);
    expect(p.angle).toBeCloseTo(Math.PI / 2);
  });
  it('never leaves the inset box', () => {
    for (let a = 0; a < Math.PI * 2; a += 0.3) {
      const p = place(Math.cos(a) * 50, Math.sin(a) * 50, 1);
      expect(p.x).toBeGreaterThanOrEqual(30 - 1e-6);
      expect(p.x).toBeLessThanOrEqual(770 + 1e-6);
      expect(p.y).toBeGreaterThanOrEqual(60 - 1e-6);
      expect(p.y).toBeLessThanOrEqual(320 + 1e-6);
    }
  });
});

describe('formatting', () => {
  it('formats time', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(65.9)).toBe('1:05');
    expect(formatTime(3725)).toBe('1:02:05');
    expect(formatTime(Number.NaN)).toBe('0:00');
  });
  it('groups numbers the Indian way', () => {
    expect(formatNumber(999)).toBe('999');
    expect(formatNumber(2071)).toBe('2,071');
    expect(formatNumber(1234567)).toBe('12,34,567');
    expect(formatNumber(-3)).toBe('0');
  });
  it('bounds percentages and pips', () => {
    expect(percent(50, 100)).toBe(50);
    expect(percent(0.2, 100)).toBe(1);
    expect(percent(200, 100)).toBe(100);
    expect(percent(1, 0)).toBe(0);
    expect(difficultyPips(0.15)).toBe(1);
    expect(difficultyPips(0.9)).toBe(5);
  });
  it('makes unknown ids readable', () => {
    expect(prettifyId('route2')).toBe('Route 2');
    expect(prettifyId('thinIce')).toBe('Thin Ice');
    expect(prettifyId('flare_pouch')).toBe('Flare Pouch');
  });
});

describe('back button', () => {
  const base = { phase: 'none' as const, panelOpen: false, busy: false };
  it.each([
    ['run', 'pause'],
    ['paused', 'resume'],
    ['camp', 'toMenu'],
    ['menu', 'exit'],
    ['boot', 'swallow'],
  ] as const)('in %s does %s', (state, action) => {
    expect(backAction({ ...base, state })).toBe(action);
  });
  it('closes the top panel first, even on the title', () => {
    expect(backAction({ ...base, state: 'menu', panelOpen: true })).toBe('closePanel');
  });
  it('covers the run-over phases', () => {
    expect(backAction({ ...base, state: 'runOver', phase: 'reviveOffer' })).toBe('declineRevive');
    expect(backAction({ ...base, state: 'runOver', phase: 'results' })).toBe('toCamp');
    expect(backAction({ ...base, state: 'runOver' })).toBe('swallow');
  });
  it('does nothing while something is in flight', () => {
    expect(backAction({ ...base, state: 'runOver', phase: 'reviveOffer', busy: true })).toBe('swallow');
  });
});

describe('tutorial', () => {
  it('only counts the current step and finishes after all of them', () => {
    const t = new TutorialProgress();
    expect(t.record('jump')).toBe(false);
    expect(t.record('move', 0.5)).toBe(false);
    expect(t.record('move', 0.6)).toBe(true);
    for (const step of TUTORIAL_STEPS.slice(1)) expect(t.record(step, 1000)).toBe(true);
    expect(t.done).toBe(true);
    expect(t.step).toBeNull();
  });
  it('can be skipped', () => {
    const t = new TutorialProgress();
    t.skip();
    expect(t.done).toBe(true);
  });
});

describe('strings', () => {
  it('has the same keys in English and Hindi, none empty, same placeholders', () => {
    const keys = Object.keys(UI_STRINGS.en).sort();
    expect(Object.keys(UI_STRINGS.hi).sort()).toEqual(keys);
    const slots = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const key of keys) {
      expect(key.startsWith('ui.')).toBe(true);
      expect(UI_STRINGS.en[key].length).toBeGreaterThan(0);
      expect(UI_STRINGS.hi[key].length).toBeGreaterThan(0);
      expect(slots(UI_STRINGS.hi[key])).toEqual(slots(UI_STRINGS.en[key]));
    }
  });
});

describe('combat feedback', () => {
  it('points the hit glow from the hero, not from the camera', () => {
    // Camera space: the hero is 6 m ahead of the camera; the attacker sits between them.
    expect(hitAngle(0, -4, 0, -6)).toBeCloseTo(Math.PI / 2); // behind = down
    expect(hitAngle(0, -9, 0, -6)).toBeCloseTo(-Math.PI / 2); // ahead = up
    expect(hitAngle(3, -6, 0, -6)).toBeCloseTo(0); // right
  });

  it('does not strobe for cold ticks', () => {
    expect(flashesOnDamage('cold', 2)).toBe(false);
    expect(flashesOnDamage('wolf', 8)).toBe(true);
    expect(flashesOnDamage('wolf', 0.1)).toBe(false);
  });

  it('marks what is off screen, and only a stalking leopard on screen', () => {
    expect(wantsThreatMarker('wolf', true, false, false)).toBe(true);
    expect(wantsThreatMarker('wolf', false, false, false)).toBe(false);
    expect(wantsThreatMarker('wolf', false, true, false)).toBe(true);
    expect(wantsThreatMarker('wolf', true, true, true)).toBe(false);
    expect(wantsThreatMarker('yak', false, true, true)).toBe(false);
    expect(wantsThreatMarker('leopard', false, true, true)).toBe(true);
  });
});
