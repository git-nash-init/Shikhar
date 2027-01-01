/**
 * Every sound effect, built from oscillators and noise. The character of each one
 * sits between 300 Hz and 5 kHz so that it survives a phone speaker.
 */
import type { SfxId } from '../core/types';
import { LEVELS } from './levels';
import { CORE_SFX } from './sfxCore';
import { EXTRA_SFX, type ExtraSfxId } from './sfxExtra';
import { PARTY_SFX, type PartySfxId } from './sfxParty';
import { THRILL_SFX, type ThrillSfxId } from './sfxThrill';
import type { SfxSpec } from './sfxTypes';

export type { SfxBus, SfxSpec } from './sfxTypes';

/** Sounds the module uses itself on top of the contract's list. */
export type OwnSfxId = ExtraSfxId | ThrillSfxId | PartySfxId;
export type AnySfxId = SfxId | OwnSfxId;

export interface SfxDef extends SfxSpec {
  /** Level trim, set from offline measurements (levels.ts). */
  level: number;
}

/** The contract's ids, for the measurement hook and tests. */
/** Interface sounds that are in the contract but defined with the rest of their family in sfxExtra. */
const CONTRACT_UI = ['uiTab', 'uiOpen', 'uiClose', 'uiSelect', 'uiTick', 'uiLocked', 'uiToast', 'uiBest', 'flowStep', 'flowToken', 'gradeStamp', 'medalTap', 'chestOpen', 'rankUp'] as const;
export const SFX_IDS = [...Object.keys(CORE_SFX), ...CONTRACT_UI, ...Object.keys(PARTY_SFX)] as SfxId[];
export const EXTRA_IDS = [...Object.keys(EXTRA_SFX), ...Object.keys(THRILL_SFX)].filter(
  (id) => !(CONTRACT_UI as readonly string[]).includes(id),
) as OwnSfxId[];

export const SFX = Object.fromEntries(
  Object.entries({ ...CORE_SFX, ...EXTRA_SFX, ...THRILL_SFX, ...PARTY_SFX }).map(([id, spec]) => [id, { ...spec, level: LEVELS[id as AnySfxId] ?? 1 }]),
) as Record<AnySfxId, SfxDef>;
