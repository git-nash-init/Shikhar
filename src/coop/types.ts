/**
 * What the game modules see of a run that is played together. `ctx.coop` holds one of these
 * while a party is on the mountain and is null at every other time, alone included: then every
 * module behaves as if this file did not exist. Types only: nothing here loads the network code.
 */
import type * as THREE from 'three';
import type { CharacterId, PlayerMoveState } from '../core/types';
import type { EmoteKind, PartyApi, PingKind, Slot } from '../net';

/** A teammate as the rules see them: the newest state the host has, the smoothed one on guests. */
export interface CoopHero {
  readonly slot: Slot;
  readonly name: string;
  readonly climber: CharacterId;
  /** As in `SLOT_COLOURS`. */
  readonly colour: string;
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  facing: number;
  state: PlayerMoveState;
  invulnerable: boolean;
  grounded: boolean;
  lantern: boolean;
  down: boolean;
}

export interface CoopRun {
  readonly party: PartyApi;
  /** This game runs the mountain: creatures, set pieces, weather, stages and the end. */
  readonly host: boolean;
  readonly self: Slot;
  /** Players at the start. The difficulty follows it for the whole run. */
  readonly size: number;
  /** Everyone has built the mountain and the go has been given; false again once it is over. */
  readonly live: boolean;
  /** The others who are there right now, in slot order. The same objects every frame. */
  readonly heroes: readonly CoopHero[];
  readonly scale: { readonly creatureHealth: number; readonly bossHealth: number; readonly creatureCount: number };
  /** What being helped up gives back, as a part of the maximum, and seconds of safety. */
  readonly revived: { readonly health: number; readonly warmth: number; readonly shield: number };
  packSize(planned: number): number;
  /** The start of the run, or of the way back into it: where this player stands. */
  startAt(out: THREE.Vector3): THREE.Vector3;
  /** Builds the teammates' figures. Called while the loading screen is up. */
  prepare(): void;
  /** Marks a place for everyone, this player included. */
  ping(kind: PingKind, x: number, z: number): void;
  emote(kind: EmoteKind): void;
  /** Tells the host that the mountain stands. */
  loaded(layout: readonly string[]): void;
}

/** One colour per seat, for the map, the marker over a teammate and the menus. Seat 0 is the host. */
export const SLOT_COLOURS: readonly string[] = ['#ffd23f', '#3fa7ff', '#b06bff', '#4fe0a0'];
