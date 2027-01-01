/** What moves on the maps, gathered once per drawing and shared by both. */
import type { DangerBook } from './dangers';
import type { Painted } from './painter';
import type { RouteFacts } from './route';
import type { Team } from './team';
import type { ThreatBook } from './threats';

export interface RouteMap extends RouteFacts {
  painted: Painted;
}

export interface Live {
  x: number;
  z: number;
  facing: number;
  down: boolean;
  /** Furthest metre reached. */
  walked: number;
  stageIndex: number;
  summit: boolean;
  bossGone: boolean;
  lastFall: number | null;
  /** Seconds, for pulses. */
  now: number;
  /** Reduce motion: no pulsing. */
  calm: boolean;
  readonly threats: ThreatBook;
  readonly dangers: DangerBook;
  readonly team: Team;
}
