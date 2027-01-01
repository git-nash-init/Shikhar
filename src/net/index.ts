/**
 * Playing together. The rest of the game imports from this file only.
 *
 *   const net = createNet({ storage: localStorage });
 *   const party = await net.host({ mode: 'online', name, climber, routeId });
 *   ... every frame: net.update(dt);
 */
import { AutoTransport } from './auto';
import { NET_CONFIG, TIMING } from './config';
import { hasLocalAddress, INVITE_MINUTES, packInvite, unpackInvite } from './localInvite';
import { Party, Signal } from './party';
import { hasWebRtc, RtcTransport } from './rtc';
import { BroadcastChannelSignalling, ManualSignalling, type Role, type Signalling } from './signalling';
import { Social, type NetStorage, type SocialBackend } from './social';
import { supabaseLoader, SupabaseSignalling, SupabaseSocialBackend, toNetError } from './supabase';
import { checkName, makeCode, readInvite, ROOM_CODE_LENGTH, secureRandom, tidyName, type RandomBytes } from './text';
import type { DirectTransport } from './transport';
import { NetError, type ConnectMode, type LocalInvite, type NetApi, type PartyApi } from './types';
import type { CharacterId, RouteId } from '../core/types';

export * from './types';
export { COOP, packSize, partyScale, type PartyScale } from './coop';
export { layoutHash } from './protocol';
export { drawQr, qrMatrix, scanQr, type QrScanner } from './qr';
export { checkName, inviteLink, NAME_MAX, NAME_MIN, readInvite, showCode, tidyName, type NameProblem } from './text';

export interface NetOptions {
  /** For the identity flag and the seat of a run that was cut short. */
  storage?: NetStorage | null;
  /** Shows the two-tabs mode for development. */
  dev?: boolean;
  config?: Partial<typeof NET_CONFIG>;
  /** Replacements for tests. */
  local?: () => number;
  wall?: () => number;
  random?: RandomBytes;
  signalling?: (mode: 'online' | 'dev') => Signalling;
  direct?: (self: string, trickle: boolean) => DirectTransport;
  socialBackend?: SocialBackend;
}

const SEAT_KEY = 'shikhar.net.seat';
interface Seat {
  mode: 'online' | 'dev';
  code: string;
  token: string;
  name: string;
  climber: CharacterId;
  /** Last moment of the run, by this device's own clock. */
  at: number;
}

/** Stands in where the browser has no WebRTC: everything goes over the relay. */
class NoDirect implements DirectTransport {
  handler = null;
  signal = null;
  connect(): void {}
  onSignal(): void {}
  send(): boolean {
    return false;
  }
  route(): null {
    return null;
  }
  poll(): void {}
  disconnect(): void {}
  dispose(): void {}
}

/** Storage may be full or forbidden; playing together must not fail because of it. */
function careful(storage: NetStorage): NetStorage {
  const attempt = <T>(work: () => T, otherwise: T): T => {
    try {
      return work();
    } catch {
      return otherwise;
    }
  };
  return {
    getItem: (key) => attempt(() => storage.getItem(key), null),
    setItem: (key, value) => attempt(() => storage.setItem(key, value), undefined),
    removeItem: (key) => attempt(() => storage.removeItem(key), undefined),
  };
}

export function createNet(options: NetOptions = {}): NetApi {
  return new Net(options);
}

class Net implements NetApi {
  readonly can: NetApi['can'];
  readonly social: Social;
  party: Party | null = null;
  private readonly parties = new Signal<PartyApi | null>();
  onParty = this.parties.on;

  private readonly config: typeof NET_CONFIG;
  private readonly storage: NetStorage | null;
  private readonly local: () => number;
  private readonly wall: () => number;
  private readonly random: RandomBytes;
  private readonly makeSignalling: (mode: 'online' | 'dev') => Signalling;
  private readonly invites = new Set<{ check(now: number): void; cancel(): void }>();
  private manual: ManualSignalling | null = null;
  private transport: AutoTransport | null = null;
  private seat: Seat | null = null;
  private seatSaved = 0;
  private opening: Signalling | null = null;
  private disposed = false;

  constructor(private readonly o: NetOptions) {
    this.config = { ...NET_CONFIG, ...o.config };
    this.storage = o.storage ? careful(o.storage) : null;
    this.local = o.local ?? (() => performance.now());
    this.wall = o.wall ?? (() => Date.now());
    this.random = o.random ?? secureRandom;
    const setUp = this.config.supabaseUrl !== '' && this.config.supabaseKey !== '';
    const load = setUp ? supabaseLoader(this.config.supabaseUrl, this.config.supabaseKey) : null;
    this.makeSignalling = o.signalling ?? ((mode) => {
      if (mode === 'dev') return new BroadcastChannelSignalling();
      if (!load) throw new NetError('notSetUp');
      return new SupabaseSignalling(load);
    });
    this.social = new Social(o.socialBackend ?? (load ? new SupabaseSocialBackend(load) : null), this.storage, this.local);
    this.can = { online: setUp || o.signalling !== undefined, local: hasWebRtc() || o.direct !== undefined, dev: o.dev === true };
  }

  private token(): string {
    return makeCode(16, this.random);
  }

  private direct(self: string, trickle: boolean): DirectTransport {
    if (this.o.direct) return this.o.direct(self, trickle);
    if (!hasWebRtc()) return new NoDirect();
    // Local mode asks nobody on the internet for anything.
    return new RtcTransport({ iceServers: trickle ? this.config.iceServers : [], trickle });
  }

  private free(name: string): void {
    if (this.disposed) throw new NetError('failed');
    if (this.party || this.opening) throw new NetError('busy');
    if (checkName(name) !== null) throw new NetError('badName');
  }

  private async meet(role: Role, mode: 'online' | 'dev', code: string, self: string): Promise<Signalling> {
    const signalling = (this.opening = this.makeSignalling(mode));
    try {
      await signalling.open(role, code, self);
      if (this.disposed) {
        signalling.dispose();
        throw new NetError('failed');
      }
      return signalling;
    } catch (error) {
      throw toNetError(error as Error);
    } finally {
      this.opening = null;
    }
  }

  private begin(role: Role, mode: ConnectMode, code: string, self: string, signalling: Signalling, who: { name: string; climber: CharacterId; routeId?: RouteId; token?: string }): Party {
    const transport = (this.transport = new AutoTransport(role, self, signalling, this.direct(self, signalling.trickle), this.local()));
    const party = new Party({
      role, mode, code, transport,
      local: this.local,
      name: tidyName(who.name),
      climber: who.climber,
      routeId: who.routeId ?? 'route1',
      token: who.token,
      joinTimeoutMs: mode === 'local' ? TIMING.localJoinMs : undefined,
      offline: () => typeof navigator !== 'undefined' && navigator.onLine === false,
      randomToken: () => this.token(),
      randomSeed: () => new DataView(this.random(4).buffer).getUint32(0) >>> 0,
      onSeat: (seat) => {
        // A local connection cannot be made again without the two codes.
        if (mode === 'local') return;
        this.seat = seat ? { mode, code, token: seat.token, name: who.name, climber: who.climber, at: 0 } : null;
        if (!seat) this.storage?.removeItem(SEAT_KEY);
      },
    });
    this.party = party;
    party.onClosed(() => {
      if (this.party !== party) return;
      if (this.seat && this.seat.at > 0) this.storage?.setItem(SEAT_KEY, JSON.stringify(this.seat));
      for (const invite of [...this.invites]) invite.cancel();
      this.party = this.manual = this.transport = this.seat = null;
      this.parties.emit(null);
    });
    return party;
  }

  async host(opts: { mode: ConnectMode; name: string; climber: CharacterId; routeId: RouteId; code?: string }): Promise<PartyApi> {
    this.free(opts.name);
    const self = this.token();
    if (opts.mode === 'local') {
      if (!this.can.local) throw new NetError('noWebRtc');
      const manual = new ManualSignalling();
      const party = this.begin('host', 'local', '', self, manual, opts);
      this.manual = manual;
      this.parties.emit(party);
      return party;
    }
    for (let tries = 0; ; tries++) {
      // Two windows on one desk agree on a room beforehand; anywhere else a code is never chosen.
      const wished = opts.mode === 'dev' && this.can.dev ? opts.code : undefined;
      const code = wished ?? makeCode(ROOM_CODE_LENGTH, this.random);
      try {
        const signalling = await this.meet('host', opts.mode, code, self);
        const party = this.begin('host', opts.mode, code, self, signalling, opts);
        this.parties.emit(party);
        return party;
      } catch (error) {
        if (!(error instanceof NetError) || error.code !== 'codeTaken' || wished || tries >= 3) throw error;
      }
    }
  }

  async join(text: string, opts: { mode?: 'online' | 'dev'; name: string; climber: CharacterId; token?: string }): Promise<PartyApi> {
    this.free(opts.name);
    const code = readInvite(text) ?? (opts.mode === 'dev' && this.can.dev && /^[A-Z0-9]{6}$/.test(text) ? text : null);
    if (!code) throw new NetError('badCode');
    const mode = opts.mode ?? 'online';
    const self = this.token();
    const signalling = await this.meet('guest', mode, code, self);
    return this.seated(this.begin('guest', mode, code, self, signalling, opts));
  }

  private async seated(party: Party): Promise<PartyApi> {
    await party.whenSeated();
    this.parties.emit(party);
    return party;
  }

  // ------------------------------------------------------------ local mode

  async createLocalInvite(): Promise<LocalInvite> {
    const { manual, transport } = this;
    if (!this.party?.state.isHost || !manual || !transport) throw new NetError('failed', 'not hosting a local party');
    if (this.party.state.members.length + this.invites.size >= 4) throw new NetError('roomFull');
    const peer = this.token();
    const id = new DataView(this.random(4).buffer).getUint32(0) >>> 0;
    const until = this.local() + INVITE_MINUTES * 60_000;
    let settle: { resolve: () => void; reject: (e: Error) => void; by: number } | null = null;
    let over = false;
    const end = (error?: NetError) => {
      if (over) return;
      over = true;
      this.invites.delete(entry);
      if (error) manual.forget(peer);
      if (error) settle?.reject(error);
      else settle?.resolve();
    };
    const entry = {
      check: (now: number) => {
        if (transport.route(peer) !== null) end();
        else if (settle && now > settle.by) end(new NetError('timeout'));
        else if (now > until) end(new NetError('inviteExpired'));
      },
      cancel: () => end(new NetError('inviteExpired')),
    };
    this.invites.add(entry);
    let sdp: string;
    try {
      sdp = await manual.offerFor(peer);
    } catch (error) {
      end(new NetError('failed'));
      throw error;
    }
    return {
      text: packInvite({ kind: 'offer', id, minute: Math.floor(this.wall() / 60_000), sdp }),
      accept: (answer) => {
        if (over) return Promise.reject(new NetError('inviteExpired'));
        let blob;
        try {
          blob = unpackInvite(answer);
          if (blob.kind !== 'answer') throw new NetError('badInvite', 'this is an invite, not an answer');
          if (blob.id !== id) throw new NetError('badInvite', 'the answer to another invite');
          if (!hasLocalAddress(blob.sdp) && !hasLocalAddress(sdp)) throw new NetError('noLocalNetwork');
        } catch (error) {
          return Promise.reject(error as Error);
        }
        manual.answered(peer, blob.sdp);
        return new Promise<void>((resolve, reject) => (settle = { resolve, reject, by: this.local() + 20_000 }));
      },
      cancel: entry.cancel,
    };
  }

  async joinLocal(invite: string, opts: { name: string; climber: CharacterId }): Promise<{ answer: string; party: Promise<PartyApi> }> {
    this.free(opts.name);
    if (!this.can.local) throw new NetError('noWebRtc');
    const blob = unpackInvite(invite);
    if (blob.kind !== 'offer') throw new NetError('badInvite', 'this is an answer, not an invite');
    const manual = new ManualSignalling();
    const party = this.begin('guest', 'local', '', this.token(), manual, opts);
    try {
      const sdp = await manual.answerTo('host', blob.sdp);
      if (!hasLocalAddress(sdp) && !hasLocalAddress(blob.sdp)) throw new NetError('noLocalNetwork');
      const seated = this.seated(party);
      // Whoever only looks at the answer must not be punished with an unhandled rejection.
      seated.catch(() => undefined);
      return { answer: packInvite({ kind: 'answer', id: blob.id, minute: blob.minute, sdp }), party: seated };
    } catch (error) {
      party.dispose();
      throw error;
    }
  }

  // ------------------------------------------------------------ coming back

  private saved(): Seat | null {
    try {
      const s = JSON.parse(this.storage?.getItem(SEAT_KEY) ?? 'null') as Seat | null;
      if (!s || typeof s.code !== 'string' || typeof s.token !== 'string' || typeof s.at !== 'number') return null;
      const age = this.wall() - s.at;
      return age >= 0 && age < TIMING.rejoinMs ? s : null;
    } catch {
      return null;
    }
  }

  get rejoinable(): NetApi['rejoinable'] {
    if (this.party) return null;
    const s = this.saved();
    return s ? { code: s.code, secondsLeft: Math.ceil((TIMING.rejoinMs - (this.wall() - s.at)) / 1000) } : null;
  }

  async rejoin(): Promise<PartyApi> {
    const s = this.saved();
    if (!s) throw new NetError('inviteExpired');
    return this.join(s.code, { mode: s.mode, name: s.name, climber: s.climber, token: s.token });
  }

  // ------------------------------------------------------------ per frame

  update(dt: number): void {
    if (this.disposed) return;
    const now = this.local();
    this.party?.update(dt);
    for (const invite of [...this.invites]) invite.check(now);
    this.social.update();
    const phase = this.party?.state.phase;
    if (this.seat && (phase === 'run' || phase === 'loading')) {
      this.seat.at = this.wall();
      if (now - this.seatSaved > 2_000) {
        this.seatSaved = now;
        this.storage?.setItem(SEAT_KEY, JSON.stringify(this.seat));
      }
    } else if (this.seat && this.seat.at > 0) {
      this.seat.at = 0;
      this.storage?.removeItem(SEAT_KEY);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.party?.dispose();
    this.disposed = true;
    this.opening?.dispose();
    this.social.dispose();
    this.parties.clear();
  }
}
