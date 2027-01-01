/**
 * Every message two games exchange, except the per-frame state (snapshot.ts).
 *
 * Game events are described by a table, so that writing, reading and checking them can
 * never disagree. Reading is strict: wrong length, unknown names, out-of-range indices and
 * left-over bytes all throw a `WireError`, which the link counts against the sender.
 */
import { CHARACTERS, ROUTES } from '../core/constants';
import type { CharacterId, CreatureKind, DamageSource, HazardKind, ItemKind, PlayerMoveState, RouteId, SetPieceKind, WeatherKind } from '../core/types';
import { MAX_PLAYERS } from './config';
import { NAME_MAX_BYTES } from './text';
import type { CoopResult, EmoteKind, GameEventMap, GameEventType, PartyPhase, PingKind, RunEnd } from './types';
import { Reader, WireError, Writer } from './wire';

// ---------------------------------------------------------------- name lists
// The order is part of the protocol: only ever append, and raise PROTOCOL_VERSION otherwise.

/** A list that must hold every member of the union `T`: a new creature or hazard is then a type error here. */
const all = <T extends string>() => <const L extends readonly T[]>(list: L & ([T] extends [L[number]] ? unknown : never)): readonly T[] => list;

export const ROUTE_IDS: readonly RouteId[] = ROUTES.map((r) => r.id);
export const CLIMBER_IDS: readonly CharacterId[] = CHARACTERS.map((c) => c.id);
export const CREATURES = all<CreatureKind>()(['yeti', 'wraith', 'guardian', 'crawler', 'leopard', 'wolf', 'bear', 'yak']);
export const HAZARDS = all<HazardKind>()(['crevasse', 'rockfall', 'avalanche', 'thinIce', 'icicles', 'ropeBridge', 'spikeTrap', 'riverCurrent']);
export const SET_PIECES = all<SetPieceKind>()(['avalancheChase', 'stampede', 'bridgeCollapse', 'rockslide', 'blizzardFront', 'iceBreakup']);
export const ITEMS = all<ItemKind>()(['herb', 'tea', 'flare', 'lanternOil', 'rope', 'stone', 'relic', 'journalPage']);
export const WEATHERS = all<WeatherKind>()(['clear', 'mist', 'snow', 'blizzard']);
export const SOURCES = all<DamageSource>()([...CREATURES, ...HAZARDS, 'cold', 'fall', 'drowning', 'exhaustion'] as readonly DamageSource[]);
export const MOVE_STATES = all<PlayerMoveState>()(['idle', 'walk', 'sprint', 'jump', 'fall', 'climb', 'slide', 'dodge', 'attack', 'hurt', 'dead']);
export const PINGS = all<PingKind>()(['thisWay', 'help', 'wait', 'danger', 'gather', 'item']);
export const EMOTES = all<EmoteKind>()(['nice', 'thanks', 'wave', 'cheer', 'sorry', 'tired', 'dance', 'snowball']);
export const PHASES = all<PartyPhase>()(['lobby', 'countdown', 'loading', 'run', 'results']);
export const ENDS = all<RunEnd>()(['summit', 'allDown', 'hostEnded', 'hostLost', 'left']);
export const CINEMATICS = ['bossIntro', 'bossDown', 'summit', 'setPiece'] as const;
/** `StateName` in src/creatures/creature.ts. */
export const CREATURE_STATES: readonly string[] = [
  'dormant', 'waking', 'idle', 'patrol', 'stalk', 'alert', 'warn', 'chase', 'circle', 'windup', 'travel', 'active', 'recover', 'retreat', 'stampede', 'stagger', 'flee', 'dead',
];
/** The ids of every attack in src/creatures/kinds.ts. */
export const ATTACKS: readonly string[] = ['leap', 'lunge', 'pounce', 'maul', 'stampede', 'fist', 'swing', 'slam', 'boulder', 'leapSlam', 'volley', 'roar'];

export type RefuseReason = 'roomFull' | 'roomInRun' | 'versionMismatch' | 'removedByHost' | 'badName' | 'worldMismatch' | 'timeout' | 'flooding';
export const REFUSALS: readonly RefuseReason[] = ['roomFull', 'roomInRun', 'versionMismatch', 'removedByHost', 'badName', 'worldMismatch', 'timeout', 'flooding'];

// ---------------------------------------------------------------- numbers on the wire

export const Y_BASE = -200;
export const Z_BASE = -64;
const STEP = 0.03;
const TURN = Math.PI * 2;

export const writeX = (w: Writer, x: number) => w.i16(x * 100);
export const readX = (r: Reader) => r.i16() / 100;
export const writeY = (w: Writer, y: number) => w.u16((y - Y_BASE) / STEP);
export const readY = (r: Reader) => r.u16() * STEP + Y_BASE;
export const writeZ = (w: Writer, z: number) => w.u16((z - Z_BASE) / STEP);
export const readZ = (r: Reader) => r.u16() * STEP + Z_BASE;
export const writeAngle = (w: Writer, a: number) => w.u8(Math.round((a / TURN) * 256) & 0xff);
export const readAngle = (r: Reader) => {
  const a = (r.u8() / 256) * TURN;
  return a > Math.PI ? a - TURN : a;
};
export const writeFrac = (w: Writer, f: number) => w.u8(f * 255);
export const readFrac = (r: Reader) => r.u8() / 255;

// ---------------------------------------------------------------- game events

/** 'fixed': 0..655 in hundredths. 'frac': 0..1. */
type Field = 'u8' | 'u16' | 'time' | 'x' | 'y' | 'z' | 'angle' | 'frac' | 'fixed' | 'bool' | 'slot' | 'ids' | readonly string[];

interface EventDef {
  readonly id: number;
  /** Who may say it. A player's event goes through the host, which stamps the sender on it. */
  readonly by: 'player' | 'host';
  /** The host keeps it to itself instead of passing it on. */
  readonly hostOnly?: boolean;
  /** Kept and replayed to a player who drops and comes back. */
  readonly keep?: boolean;
  /** At most this many per second from one player. */
  readonly rate: number;
  readonly fields: Readonly<Record<string, Field>>;
}

export const EVENTS: { readonly [K in GameEventType]: EventDef & { readonly fields: { readonly [F in keyof GameEventMap[K]]: Field } } } = {
  strike: { id: 1, by: 'player', hostOnly: true, rate: 5, fields: { targets: 'ids', damage: 'u16', dir: 'angle' } },
  flare: { id: 2, by: 'player', rate: 2, fields: { x: 'x', z: 'z' } },
  pickup: { id: 3, by: 'player', rate: 12, fields: { item: ITEMS, x: 'x', z: 'z' } },
  hazard: { id: 4, by: 'player', keep: true, rate: 8, fields: { hazardId: 'u16', kind: HAZARDS, time: 'time', x: 'x', z: 'z' } },
  downed: { id: 5, by: 'player', rate: 1, fields: { cause: SOURCES } },
  ping: { id: 6, by: 'player', rate: 2, fields: { kind: PINGS, x: 'x', z: 'z' } },
  emote: { id: 7, by: 'player', rate: 2, fields: { kind: EMOTES } },

  creatureSpawned: { id: 20, by: 'host', rate: 60, fields: { id: 'u16', kind: CREATURES, x: 'x', z: 'z', heading: 'angle', maxHealth: 'u16', boss: 'bool', difficulty: 'fixed' } },
  creatureHit: { id: 21, by: 'host', rate: 60, fields: { id: 'u16', damage: 'u16', by: 'slot', health: 'u16' } },
  creatureDied: { id: 22, by: 'host', rate: 60, fields: { id: 'u16', kind: CREATURES, by: 'slot', x: 'x', z: 'z' } },
  creatureGone: { id: 23, by: 'host', rate: 60, fields: { id: 'u16' } },
  creatureStrike: { id: 24, by: 'host', rate: 60, fields: { id: 'u16', attack: ATTACKS, time: 'time', x: 'x', z: 'z', heading: 'angle', aimX: 'x', aimZ: 'z' } },
  projectile: {
    id: 25, by: 'host', rate: 60,
    fields: { id: 'u16', owner: 'u16', attack: ATTACKS, time: 'time', span: 'fixed', fromX: 'x', fromY: 'y', fromZ: 'z', toX: 'x', toY: 'y', toZ: 'z' },
  },
  setPiece: { id: 26, by: 'host', keep: true, rate: 60, fields: { index: 'u8', kind: SET_PIECES, time: 'time', x: 'x', z: 'z' } },
  setPieceEnded: { id: 27, by: 'host', keep: true, rate: 60, fields: { index: 'u8', survived: 'bool' } },
  weather: { id: 28, by: 'host', keep: true, rate: 60, fields: { kind: WEATHERS, intensity: 'frac', time: 'time' } },
  stage: { id: 29, by: 'host', keep: true, rate: 60, fields: { index: 'u8', time: 'time' } },
  cinematic: { id: 30, by: 'host', rate: 60, fields: { kind: CINEMATICS, time: 'time', seconds: 'fixed', x: 'x', z: 'z' } },
  revived: { id: 31, by: 'host', rate: 60, fields: { slot: 'slot', by: 'slot' } },
};

const EVENT_BY_ID = new Map<number, GameEventType>();
for (const type of Object.keys(EVENTS) as GameEventType[]) EVENT_BY_ID.set(EVENTS[type].id, type);

export const MAX_TARGETS = 8;

function writeField(w: Writer, field: Field, value: unknown): void {
  if (typeof field !== 'string') {
    const i = field.indexOf(value as string);
    if (i < 0) throw new RangeError(`unknown name ${String(value)}`);
    w.u8(i);
    return;
  }
  const n = value as number;
  switch (field) {
    case 'u8': case 'slot': w.u8(n); break;
    case 'u16': w.u16(n); break;
    case 'time': w.u32(n); break;
    case 'x': writeX(w, n); break;
    case 'y': writeY(w, n); break;
    case 'z': writeZ(w, n); break;
    case 'angle': writeAngle(w, n); break;
    case 'frac': writeFrac(w, n); break;
    case 'fixed': w.u16(n * 100); break;
    case 'bool': w.u8(value ? 1 : 0); break;
    case 'ids': {
      const ids = (value as readonly number[]).slice(0, MAX_TARGETS);
      w.u8(ids.length);
      for (const id of ids) w.u16(id);
      break;
    }
  }
}

function readField(r: Reader, field: Field): unknown {
  if (typeof field !== 'string') return field[r.index(field.length)];
  switch (field) {
    case 'u8': return r.u8();
    case 'slot': return r.index(MAX_PLAYERS);
    case 'u16': return r.u16();
    case 'time': return r.u32();
    case 'x': return readX(r);
    case 'y': return readY(r);
    case 'z': return readZ(r);
    case 'angle': return readAngle(r);
    case 'frac': return readFrac(r);
    case 'fixed': return r.u16() / 100;
    case 'bool': return r.index(2) === 1;
    case 'ids': {
      const n = r.index(MAX_TARGETS + 1);
      const ids: number[] = [];
      for (let i = 0; i < n; i++) ids.push(r.u16());
      return ids;
    }
  }
}

// ---------------------------------------------------------------- messages

export interface WireMember {
  slot: number;
  name: string;
  climber: CharacterId;
  ready: boolean;
  connected: boolean;
  loaded: boolean;
}

/** The whole lobby, sent again on every change: a guest can never be half up to date. */
export interface LobbyWire {
  phase: PartyPhase;
  routeId: RouteId;
  daily: boolean;
  seed: number;
  runId: number;
  partySize: number;
  /** End of the countdown, or the moment the run begins, on the shared clock. */
  at: number;
  members: WireMember[];
}

export interface Hello {
  version: number;
  name: string;
  climber: CharacterId;
  /** From an earlier welcome: gives the player their old seat back. */
  token: string;
}

export type Message =
  | { t: 'hello'; hello: Hello }
  | { t: 'welcome'; slot: number; token: string }
  | { t: 'refuse'; reason: RefuseReason }
  | { t: 'lobby'; lobby: LobbyWire }
  | { t: 'set'; ready: boolean; climber: CharacterId }
  | { t: 'loaded'; hash: number }
  | { t: 'leave' }
  | { t: 'result'; result: CoopResult }
  | GameMessage;

export type GameMessage = { [K in GameEventType]: { t: 'event'; type: K; from: number; replay: boolean; data: GameEventMap[K] } }[GameEventType];

const HELLO = 1;
const WELCOME = 2;
const REFUSE = 3;
const LOBBY = 4;
const SET = 5;
const LOADED = 6;
const LEAVE = 7;
const RESULT = 8;
const EVENT = 9;

const TOKEN_BYTES = 24;
const flags = (...bits: boolean[]) => bits.reduce((n, on, i) => (on ? n | (1 << i) : n), 0);

const scratch = new Writer(512);

export function encodeMessage(m: Message): Uint8Array {
  const w = scratch.reset();
  switch (m.t) {
    case 'hello':
      // The version stays in front for good, so that any two versions can tell each other apart.
      w.u8(HELLO).u16(m.hello.version).str(m.hello.name).u8(CLIMBER_IDS.indexOf(m.hello.climber)).str(m.hello.token);
      break;
    case 'welcome': w.u8(WELCOME).u8(m.slot).str(m.token); break;
    case 'refuse': w.u8(REFUSE).u8(REFUSALS.indexOf(m.reason)); break;
    case 'lobby': {
      const l = m.lobby;
      w.u8(LOBBY).u8(PHASES.indexOf(l.phase)).u8(ROUTE_IDS.indexOf(l.routeId)).u8(l.daily ? 1 : 0).u32(l.seed).u16(l.runId).u8(l.partySize).u32(l.at);
      w.u8(l.members.length);
      for (const p of l.members) w.u8(p.slot).u8(CLIMBER_IDS.indexOf(p.climber)).u8(flags(p.ready, p.connected, p.loaded)).str(p.name);
      break;
    }
    case 'set': w.u8(SET).u8(m.ready ? 1 : 0).u8(CLIMBER_IDS.indexOf(m.climber)); break;
    case 'loaded': w.u8(LOADED).u32(m.hash); break;
    case 'leave': w.u8(LEAVE); break;
    case 'result': {
      const { result } = m;
      w.u8(RESULT).u8(ENDS.indexOf(result.end)).u32(result.elapsed * 100).u16(result.distance * 10).u8(result.stageReached).u8(result.members.length);
      for (const p of result.members) w.u8(p.slot).u16(p.kills).u8(p.revives).u8(p.downs).u16(p.damage);
      break;
    }
    case 'event': {
      const def: EventDef = EVENTS[m.type];
      w.u8(EVENT).u8(def.id).u8(m.from | (m.replay ? 0x80 : 0));
      const data = m.data as unknown as Record<string, unknown>;
      for (const name of Object.keys(def.fields)) writeField(w, def.fields[name], data[name]);
      break;
    }
  }
  return w.done();
}

export function decodeMessage(bytes: Uint8Array): Message {
  const r = new Reader(bytes);
  const message = read(r);
  r.end();
  return message;
}

function read(r: Reader): Message {
  switch (r.u8()) {
    case HELLO: {
      const version = r.u16();
      try {
        return { t: 'hello', hello: { version, name: r.str(NAME_MAX_BYTES), climber: CLIMBER_IDS[r.index(CLIMBER_IDS.length)], token: r.str(TOKEN_BYTES) } };
      } catch (error) {
        // Another version may shape the rest differently: its number is all that is needed.
        r.at += r.left;
        if (error instanceof WireError) return { t: 'hello', hello: { version: -1, name: '', climber: CLIMBER_IDS[0], token: '' } };
        throw error;
      }
    }
    case WELCOME: return { t: 'welcome', slot: r.index(MAX_PLAYERS), token: r.str(TOKEN_BYTES) };
    case REFUSE: return { t: 'refuse', reason: REFUSALS[r.index(REFUSALS.length)] };
    case LOBBY: {
      const phase = PHASES[r.index(PHASES.length)];
      const routeId = ROUTE_IDS[r.index(ROUTE_IDS.length)];
      const daily = r.index(2) === 1;
      const seed = r.u32();
      const runId = r.u16();
      const partySize = r.index(MAX_PLAYERS + 1);
      const at = r.u32();
      const n = r.index(MAX_PLAYERS + 1);
      const members: WireMember[] = [];
      for (let i = 0; i < n; i++) {
        const slot = r.index(MAX_PLAYERS);
        if (members.some((m) => m.slot === slot)) throw new WireError('seat twice');
        const climber = CLIMBER_IDS[r.index(CLIMBER_IDS.length)];
        const bits = r.index(8);
        members.push({ slot, climber, ready: (bits & 1) !== 0, connected: (bits & 2) !== 0, loaded: (bits & 4) !== 0, name: r.str(NAME_MAX_BYTES) });
      }
      return { t: 'lobby', lobby: { phase, routeId, daily, seed, runId, partySize, at, members } };
    }
    case SET: return { t: 'set', ready: r.index(2) === 1, climber: CLIMBER_IDS[r.index(CLIMBER_IDS.length)] };
    case LOADED: return { t: 'loaded', hash: r.u32() };
    case LEAVE: return { t: 'leave' };
    case RESULT: {
      const end = ENDS[r.index(ENDS.length)];
      const elapsed = r.u32() / 100;
      const distance = r.u16() / 10;
      const stageReached = r.u8();
      const n = r.index(MAX_PLAYERS + 1);
      const members = [];
      for (let i = 0; i < n; i++) members.push({ slot: r.index(MAX_PLAYERS), kills: r.u16(), revives: r.u8(), downs: r.u8(), damage: r.u16() });
      return { t: 'result', result: { end, elapsed, distance, stageReached, members } };
    }
    case EVENT: {
      const type = EVENT_BY_ID.get(r.u8());
      if (!type) throw new WireError('unknown event');
      const who = r.u8();
      const from = who & 0x7f;
      if (from >= MAX_PLAYERS) throw new WireError('bad seat');
      const def: EventDef = EVENTS[type];
      const data: Record<string, unknown> = {};
      for (const name of Object.keys(def.fields)) data[name] = readField(r, def.fields[name]);
      return { t: 'event', type, from, replay: (who & 0x80) !== 0, data } as unknown as GameMessage;
    }
    default: throw new WireError('unknown message');
  }
}

/**
 * A fingerprint of the planned mountain: give it the kinds, in order, of hazards, creature
 * waves and set pieces (not positions, whose last digit may differ between devices).
 */
export function layoutHash(parts: readonly (string | number)[]): number {
  let h = 2166136261;
  for (const part of parts) {
    const text = `${part}|`;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  }
  // Zero means "no hash".
  return h >>> 0 || 1;
}
