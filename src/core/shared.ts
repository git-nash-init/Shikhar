import type { GameContext } from './types';

/**
 * Is the hero out on the mountain with time running? Alone that is the state 'run'. In a shared run
 * the pause screen only lies over a game that goes on, because nobody can stop it for the others.
 */
export function onTheMountain(ctx: GameContext): boolean {
  const { state } = ctx.flow;
  return state === 'run' || (state === 'paused' && !!ctx.coop);
}
