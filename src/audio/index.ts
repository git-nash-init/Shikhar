/**
 * PLACEHOLDER audio: silent. The audio owner replaces the internals (generated
 * wind, water, footsteps, creature sounds, music) while keeping `createAudio`
 * and the AudioApi contract.
 */
import type { AudioApi, GameContext } from '../core/types';

export function createAudio(_ctx: GameContext): AudioApi {
  return {
    unlock() {},
    play() {},
    setMusicState() {},
    applySettings() {},
    setSuspended() {},
  };
}
