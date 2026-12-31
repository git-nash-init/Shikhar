/**
 * The events the meta layer listens to. Payloads ask only for the fields that
 * are read, so the game's own richer payloads fit without conversion.
 */
import type { BiomeId, CreatureKind, DamageSource, HazardKind, ItemKind, RouteId, SetPieceKind, ToolId } from '../core/types';

export interface MetaEvents {
  // Already emitted by the game.
  'run:started': { plan: { routeId: RouteId; daily: boolean; seed: number } };
  'run:stageEntered': { index: number; biome: BiomeId };
  'checkpoint:reached': { index: number };
  'run:summit': object;
  'run:revived': object;
  'player:damaged': { amount: number; source: DamageSource };
  'player:died': { cause: DamageSource };
  'player:step': object;
  'creature:died': { kind: CreatureKind };
  'hazard:triggered': { kind: HazardKind };
  'item:collected': { kind: ItemKind; amount: number };
  'item:used': { kind: ToolId };
  'thrill:nearMiss': { source: DamageSource };
  'thrill:cinematic': { kind: 'bossIntro' | 'bossDown' | 'summit' | 'setPiece' };
  'setPiece:started': { kind: SetPieceKind };
  'setPiece:ended': { kind: SetPieceKind; survived: boolean };

  // To be added by their owners; see docs/RETENTION.md. All are optional: without them the
  // feature they feed stays quiet and nothing else changes.
  /** What the layout holds, right after 'run:started'. Feeds the "all relics" medal. */
  'run:layout': { relics: number };
  /** An obstacle is behind the hero. Once seen in a run, the built-in guess is switched off. */
  'hazard:cleared': { kind: HazardKind; untouched: boolean };
  /** The hero walked past the cairn of the last fall. */
  'cairn:passed': object;
  /** The number of climbers in the party, this one included. */
  'coop:party': { players: number };
  /** This player brought a teammate back to their feet. */
  'coop:revivedTeammate': object;
}

export type MetaEventName = keyof MetaEvents;

/** For wiring: subscribe to each of these and pass it on. */
export const META_EVENTS: readonly MetaEventName[] = [
  'run:started', 'run:stageEntered', 'checkpoint:reached', 'run:summit', 'run:revived', 'player:damaged', 'player:died',
  'player:step', 'creature:died', 'hazard:triggered', 'item:collected', 'item:used', 'thrill:nearMiss', 'thrill:cinematic',
  'setPiece:started', 'setPiece:ended', 'run:layout', 'hazard:cleared', 'cairn:passed', 'coop:party', 'coop:revivedTeammate',
];
