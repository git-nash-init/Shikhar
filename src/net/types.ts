/**
 * What the rest of the game sees of the network layer. No other file of `src/net/` needs to
 * be imported outside it. The integration is described in docs/MULTIPLAYER.md.
 */
import type { CharacterId, CreatureKind, DamageSource, HazardKind, ItemKind, PlayerMoveState, RouteId, SetPieceKind, WeatherKind } from '../core/types';

/** A seat in the party: 0 is always the host. */
export type Slot = number;

export type NetErrorCode =
  /** No online service has been set up for this build. */
  | 'notSetUp'
  | 'offline'
  /** The online service is full or resting; try again later. */
  | 'serviceBusy'
  | 'noWebRtc'
  | 'roomNotFound'
  | 'roomFull'
  /** The party is already on the mountain. */
  | 'roomInRun'
  | 'codeTaken'
  /** The two players have different versions of the game. */
  | 'versionMismatch'
  | 'removedByHost'
  | 'badCode'
  /** A pasted or scanned local invite cannot be read. */
  | 'badInvite'
  | 'inviteExpired'
  /** No Wi-Fi or hotspot to meet on. */
  | 'noLocalNetwork'
  | 'timeout'
  | 'connectionLost'
  | 'hostLeft'
  | 'flooding'
  /** The two games built different mountains from the same seed. */
  | 'worldMismatch'
  | 'badName'
  | 'notFriends'
  | 'notFound'
  | 'blocked'
  | 'rateLimited'
  | 'busy'
  | 'failed';

export class NetError extends Error {
  constructor(readonly code: NetErrorCode, detail = '') {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'NetError';
  }
}

export type ConnectMode = 'online' | 'local' | 'dev';

// ---------------------------------------------------------------- lobby

export type PartyPhase = 'lobby' | 'countdown' | 'loading' | 'run' | 'results';

export interface PartyMember {
  readonly slot: Slot;
  readonly name: string;
  readonly climber: CharacterId;
  readonly ready: boolean;
  /** False while the seat is being kept for a player who dropped. */
  readonly connected: boolean;
  readonly loaded: boolean;
  readonly host: boolean;
}

export interface RunSetup {
  readonly routeId: RouteId;
  readonly daily: boolean;
  readonly seed: number;
}

export interface PartyState {
  readonly phase: PartyPhase;
  readonly mode: ConnectMode;
  /** Room code; empty in local mode. */
  readonly code: string;
  readonly self: Slot;
  readonly isHost: boolean;
  readonly members: readonly PartyMember[];
  /** Route and seed. The seed is only meaningful from 'loading' on. */
  readonly setup: RunSetup;
  /** Players who started the current run; the difficulty follows this number for the whole run. */
  readonly partySize: number;
  /** Changes with every run. */
  readonly runId: number;
  /** Seconds until the countdown or the go; 0 in other phases. */
  readonly secondsLeft: number;
}

export type RunEnd = 'summit' | 'allDown' | 'hostEnded' | 'hostLost' | 'left';

export interface MemberResult {
  slot: Slot;
  kills: number;
  revives: number;
  downs: number;
  damage: number;
}

export interface CoopResult {
  end: RunEnd;
  elapsed: number;
  distance: number;
  stageReached: number;
  members: MemberResult[];
}

// ---------------------------------------------------------------- state sent every few frames

/** What the local hero looks like right now. Fill one object and reuse it. */
export interface HeroSample {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Radians around Y, as in `PlayerApi.facing`. */
  facing: number;
  state: PlayerMoveState;
  /** Goes up by one each time a one-shot animation starts again (strike, dodge, hurt, jump). */
  stateSeq: number;
  /** 0..1 of the maximum. */
  health: number;
  warmth: number;
  stamina: number;
  down: boolean;
  /** In the invulnerable part of a dodge. */
  invulnerable: boolean;
  lantern: boolean;
  grounded: boolean;
  /** Holds a relic, for the pose. */
  carrying: boolean;
  /** In a menu or a cutscene: teammates see that the player is not in control. */
  busy: boolean;
}

/** A teammate, smoothed for drawing. The object is reused: copy what you keep. */
export interface HeroView extends HeroSample {
  readonly slot: Slot;
  /** False until the first state has arrived and again when nothing has come for a while. */
  fresh: boolean;
  /** 0..1 while a teammate is helping this player up. */
  reviveProgress: number;
}

/** What the host's creature system must expose. `Creature` in src/creatures already fits. */
export interface CreatureSource {
  readonly id: number;
  readonly kind: CreatureKind;
  readonly boss: boolean;
  readonly position: { readonly x: number; readonly z: number };
  readonly heading: number;
  readonly speed: number;
  readonly lift: number;
  readonly state: string;
  /** Seconds since the state began, and how long it lasts (0: open end). */
  readonly stateTime: number;
  readonly stateSpan: number;
  readonly attack: { readonly id: string } | null;
  readonly aimX: number;
  readonly aimZ: number;
  readonly health: number;
  readonly maxHealth: number;
  readonly alerted: boolean;
  readonly enraged: boolean;
  readonly phase: number;
  /** The player it is after. */
  readonly target?: Slot;
}

/** A creature as a guest should draw it. Reused between frames; `id` is stable for the run. */
export interface CreatureView {
  id: number;
  kind: CreatureKind;
  boss: boolean;
  x: number;
  z: number;
  heading: number;
  speed: number;
  lift: number;
  state: string;
  stateTime: number;
  stateSpan: number;
  attack: string | null;
  aimX: number;
  aimZ: number;
  health: number;
  maxHealth: number;
  alerted: boolean;
  enraged: boolean;
  phase: number;
  target: Slot;
}

/** Something else that moves and must be in the same place for everyone (a rolling rock). */
export interface Mover {
  id: number;
  /** Free for the game to define, 0..255. */
  kind: number;
  x: number;
  y: number;
  z: number;
}

// ---------------------------------------------------------------- events

export type PingKind = 'thisWay' | 'help' | 'wait' | 'danger' | 'gather' | 'item';
export type EmoteKind = 'nice' | 'thanks' | 'wave' | 'cheer' | 'sorry' | 'tired' | 'dance' | 'snowball';

/** Facts any player may report about themselves. Sent to everyone else through the host. */
export interface PlayerEventMap {
  /** The axe hit these creatures. Goes to the host only, which applies the damage. */
  strike: { targets: number[]; damage: number; dir: number };
  /** Goes to the host (which scares the creatures) and to everyone for the light. */
  flare: { x: number; z: number };
  /** Loot is per player: this only wakes guardians (relic) and shows teammates what was found. */
  pickup: { item: ItemKind; x: number; z: number };
  /** An obstacle was set off here. The first report of an id wins; `time` is the shared clock. */
  hazard: { hazardId: number; kind: HazardKind; time: number; x: number; z: number };
  downed: { cause: DamageSource };
  ping: { kind: PingKind; x: number; z: number };
  emote: { kind: EmoteKind };
}

/** What only the host may say. */
export interface HostEventMap {
  creatureSpawned: { id: number; kind: CreatureKind; x: number; z: number; heading: number; maxHealth: number; boss: boolean; difficulty: number };
  creatureHit: { id: number; damage: number; by: Slot; health: number };
  creatureDied: { id: number; kind: CreatureKind; by: Slot; x: number; z: number };
  /** Left behind or taken away: remove it without a death. */
  creatureGone: { id: number };
  /** A blow lands: every game checks it against its own hero only. */
  creatureStrike: { id: number; attack: string; time: number; x: number; z: number; heading: number; aimX: number; aimZ: number };
  projectile: { id: number; owner: number; attack: string; time: number; span: number; fromX: number; fromY: number; fromZ: number; toX: number; toY: number; toZ: number };
  setPiece: { index: number; kind: SetPieceKind; time: number; x: number; z: number };
  setPieceEnded: { index: number; survived: boolean };
  weather: { kind: WeatherKind; intensity: number; time: number };
  stage: { index: number; time: number };
  cinematic: { kind: 'bossIntro' | 'bossDown' | 'summit' | 'setPiece'; time: number; seconds: number; x: number; z: number };
  /** Sent by the session itself when a teammate has helped someone up. */
  revived: { slot: Slot; by: Slot };
}

export type GameEventMap = PlayerEventMap & HostEventMap;
export type GameEventType = keyof GameEventMap;

export type IncomingEvent = {
  [K in GameEventType]: { readonly type: K; readonly from: Slot; readonly data: GameEventMap[K]; /** Replayed to a player who came back. */ readonly replay: boolean };
}[GameEventType];

// ---------------------------------------------------------------- the api

export interface NetStats {
  route: 'direct' | 'relay' | 'loopback' | 'none';
  /** Milliseconds to the host and back (for the host: the slowest guest). */
  rtt: number;
  bytesOutPerSecond: number;
  bytesInPerSecond: number;
  packetsOutPerSecond: number;
  packetsInPerSecond: number;
  badMessages: number;
  /** How far in the past teammates and creatures are drawn, in milliseconds. */
  delay: number;
}

export type PartyNotice =
  | { kind: 'joined' | 'left' | 'dropped' | 'rejoined' | 'removed'; slot: Slot; name: string }
  /** Host lost or found again. */
  | { kind: 'hostSilent' | 'hostBack' }
  | { kind: 'route'; route: 'direct' | 'relay'; slot: Slot };

/** Everything the game does with a running party. */
export interface PartyApi {
  readonly state: PartyState;
  /** It is over for this player; nothing more will come of it. */
  readonly closed: boolean;
  readonly stats: NetStats;
  /** Milliseconds on the clock all players share. Event times are on it. */
  readonly time: number;
  /** The moment on that clock that teammates and creatures are being drawn at. */
  readonly viewTime: number;

  // lobby
  setReady(ready: boolean): void;
  setClimber(id: CharacterId): void;
  /** Host only from here on. */
  setRoute(routeId: RouteId, opts?: { daily?: boolean; seed?: number }): void;
  remove(slot: Slot): void;
  /** Everyone is ready: starts the countdown. False when it cannot start yet. */
  start(): boolean;
  cancelStart(): void;
  /** After the results: the same party, back in the lobby. */
  backToLobby(): void;

  // run
  /** The mountain is built. `layoutHash` comes from `layoutHash()` over the planned layout. */
  loaded(layoutHash: number): void;
  sendHero(sample: HeroSample): void;
  /** Teammates only, in slot order. */
  readonly heroes: readonly HeroView[];
  /** 0..1 while a teammate is helping this player up. */
  readonly ownRevive: number;
  /** Host: the newest known position of a player, a little ahead of the smoothed one. */
  latestHero(slot: Slot): HeroView | null;
  /** Host: call once per frame with the living creatures and other movers. */
  publish(creatures: readonly CreatureSource[], movers?: readonly Mover[]): void;
  /** Guest: what to draw this frame. */
  readonly creatures: readonly CreatureView[];
  readonly movers: readonly Mover[];
  send<K extends keyof PlayerEventMap>(type: K, data: PlayerEventMap[K]): void;
  sendHost<K extends keyof HostEventMap>(type: K, data: HostEventMap[K]): void;
  /** Host: everyone has been down for a moment. The game answers with `endRun('allDown', ...)`. */
  readonly allDown: boolean;
  /** Host: the run is over. Rewards are worked out by each game for its own player. */
  endRun(end: RunEnd, facts: { elapsed: number; distance: number; stageReached: number }): void;
  leave(): void;

  // news
  onEvent(handler: (event: IncomingEvent) => void): () => void;
  onChange(handler: (state: PartyState) => void): () => void;
  onNotice(handler: (notice: PartyNotice) => void): () => void;
  onResult(handler: (result: CoopResult) => void): () => void;
  /** The party is over for this player. */
  onClosed(handler: (why: NetErrorCode | 'left') => void): () => void;
}

// ---------------------------------------------------------------- friends

export type FriendPresence = 'offline' | 'online' | 'camp' | 'party' | 'run';

export interface Profile {
  readonly name: string;
  /** Eight letters and digits; show it with `showCode`. */
  readonly friendCode: string;
}

export interface Friend {
  readonly id: string;
  readonly name: string;
  readonly friendCode: string;
  readonly presence: FriendPresence;
  readonly partySize: number;
}

export interface FriendRequest {
  readonly id: string;
  readonly from: { id: string; name: string; friendCode: string };
}

export interface PartyMail {
  readonly id: string;
  /** An invitation to their party, or a wish to join yours. */
  readonly kind: 'invite' | 'joinRequest';
  readonly from: { id: string; name: string };
  /** The room to join (invitations only). */
  readonly roomCode: string;
  readonly expiresAt: number;
  /** An invitation that answers this player's own wish to join: join without asking again. */
  readonly asked: boolean;
}

export interface SocialState {
  readonly status: 'notSetUp' | 'signedOut' | 'connecting' | 'ready' | 'offline';
  readonly me: Profile | null;
  readonly friends: readonly Friend[];
  readonly requests: readonly FriendRequest[];
  readonly sent: readonly { id: string; name: string }[];
  readonly mail: readonly PartyMail[];
}

export type ReportReason = 'name' | 'behaviour' | 'cheating';

export interface SocialApi {
  readonly state: SocialState;
  /** This device already has an identity: `signIn` may be called at start without asking. */
  readonly known: boolean;
  /** The friends panel is open: look more often. */
  watch(on: boolean): void;
  onChange(handler: (state: SocialState) => void): () => void;
  onMail(handler: (mail: PartyMail) => void): () => void;
  onRequest(handler: (request: FriendRequest) => void): () => void;
  /** Creates the identity on first use. Call only when the player opens Play with friends. */
  signIn(name: string): Promise<Profile>;
  rename(name: string): Promise<Profile>;
  addFriend(code: string): Promise<'sent' | 'friends'>;
  answerRequest(id: string, accept: boolean): Promise<void>;
  removeFriend(id: string): Promise<void>;
  block(id: string): Promise<void>;
  report(id: string, reason: ReportReason): Promise<void>;
  /** Asks a friend into the room, or asks to join theirs. */
  invite(friendId: string, roomCode: string): Promise<void>;
  askToJoin(friendId: string): Promise<void>;
  /** For an invitation: returns the room code. For a join request: answers it with an invitation to `roomCode`. */
  acceptMail(id: string, roomCode?: string): Promise<string>;
  declineMail(id: string): Promise<void>;
  setPresence(presence: FriendPresence, partySize: number): void;
  refresh(): Promise<void>;
  /** Removes the identity and everything stored with it. */
  deleteAccount(): Promise<void>;
}

/** One guest's place, while the two codes are being exchanged by hand. */
export interface LocalInvite {
  /** Text for the QR code and for pasting. */
  readonly text: string;
  /** Hand in what the guest's phone shows. */
  accept(answer: string): Promise<void>;
  cancel(): void;
}

export interface NetApi {
  /** What this device and build can do, for greying out buttons. */
  readonly can: { online: boolean; local: boolean; dev: boolean };
  readonly party: PartyApi | null;
  readonly social: SocialApi;
  onParty(handler: (party: PartyApi | null) => void): () => void;

  /** `code`: dev mode only, a room agreed beforehand. */
  host(opts: { mode: ConnectMode; name: string; climber: CharacterId; routeId: RouteId; code?: string }): Promise<PartyApi>;
  join(code: string, opts: { mode?: 'online' | 'dev'; name: string; climber: CharacterId }): Promise<PartyApi>;
  /** Local mode, host: one invite per guest. */
  createLocalInvite(): Promise<LocalInvite>;
  /** Local mode, guest: reads the host's invite and gives the answer to show back. `party` resolves once connected. */
  joinLocal(invite: string, opts: { name: string; climber: CharacterId }): Promise<{ answer: string; party: Promise<PartyApi> }>;
  /** A run this device dropped out of less than 30 seconds ago, even after a restart. */
  readonly rejoinable: { code: string; secondsLeft: number } | null;
  rejoin(): Promise<PartyApi>;

  /** Call every frame in every state of the game, paused or not. */
  update(dt: number): void;
  dispose(): void;
}
