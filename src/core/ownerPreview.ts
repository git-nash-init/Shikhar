import { CHARACTERS, ROUTES } from './constants';
import type { SaveStore } from './save';

/**
 * The owner's own test build: ads removed and every climber and route open, so the
 * whole game can be looked at on a phone without paying or grinding. It is switched
 * on only at build time (VITE_OWNER_PREVIEW=1) and the Android release build refuses
 * to package it. A store build never sets it.
 */
export const OWNER_PREVIEW: boolean =
  (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_OWNER_PREVIEW === '1';

const STARTING_STONES = 5000;
const MODULE = 'ownerPreview';

/** Opens everything in the save. Safe to call on every launch. */
export function applyOwnerPreview(save: SaveStore): void {
  const data = save.data;
  data.adsRemoved = true;
  for (const character of CHARACTERS) {
    if (!data.unlockedCharacters.includes(character.id)) data.unlockedCharacters.push(character.id);
  }
  for (const route of ROUTES) {
    if (!data.summitedRoutes.includes(route.id)) data.summitedRoutes.push(route.id);
  }
  // Stones for trying the gear are given once, not on every launch.
  const slot = save.module<{ stonesGiven: boolean }>(MODULE, { stonesGiven: false });
  if (!slot.stonesGiven) {
    data.stones += STARTING_STONES;
    slot.stonesGiven = true;
  }
  save.commit();
}
