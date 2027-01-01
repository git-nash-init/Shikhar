import { describe, expect, it } from 'vitest';
import { InputState } from '../../src/core/input';

describe('walk lock', () => {
  it('keeps the hero walking ahead with nothing held', () => {
    const input = new InputState();
    expect(input.moveY).toBe(0);
    input.setWalkLock(true);
    expect(input.moveY).toBe(1);
    expect(input.moveX).toBe(0);
  });

  it('still lets the stick steer to the side, without going faster than a full push', () => {
    const input = new InputState();
    input.setWalkLock(true);
    input.setMove(1, 0);
    expect(Math.hypot(input.moveX, input.moveY)).toBeCloseTo(1, 5);
    expect(input.moveX).toBeGreaterThan(0);
    expect(input.moveY).toBeGreaterThan(0);
  });

  it('is dropped by hand, and by a change of state', () => {
    const input = new InputState();
    input.setWalkLock(true);
    input.setWalkLock(false);
    expect(input.moveY).toBe(0);
    input.setWalkLock(true);
    input.reset();
    expect(input.walkLock).toBe(false);
    expect(input.moveY).toBe(0);
  });
});
