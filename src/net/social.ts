/** Friends: who they are, who is about, and asking each other along. */
import { SOCIAL } from './config';
import { Signal } from './party';
import { checkName, FRIEND_CODE_LENGTH, makeCode, readCode, ROOM_CODE_LENGTH, tidyName, type RandomBytes } from './text';
import {
  NetError,
  type Friend, type FriendPresence, type FriendRequest, type PartyMail, type Profile, type ReportReason, type SocialApi, type SocialState,
} from './types';

export interface SocialSnapshot {
  me: Profile | null;
  friends: Friend[];
  requests: FriendRequest[];
  sent: { id: string; name: string }[];
  /** Time left instead of a time of day: clocks on phones are often wrong. */
  mail: (Omit<PartyMail, 'expiresAt' | 'asked'> & { secondsLeft: number })[];
}

/** Where friends are kept. Requests are named by the other player's id. */
export interface SocialBackend {
  signIn(name: string): Promise<void>;
  rename(name: string): Promise<void>;
  /** Says "still here" and fetches everything in one go. */
  sync(presence: FriendPresence, partySize: number): Promise<SocialSnapshot>;
  addFriend(code: string): Promise<'sent' | 'friends'>;
  answerRequest(id: string, accept: boolean): Promise<void>;
  removeFriend(id: string): Promise<void>;
  block(id: string): Promise<void>;
  report(id: string, reason: ReportReason): Promise<void>;
  sendMail(to: string, kind: 'invite' | 'joinRequest', roomCode: string): Promise<void>;
  dropMail(id: string): Promise<void>;
  deleteAccount(): Promise<void>;
}

export interface NetStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const KNOWN_KEY = 'shikhar.net.known';
const empty = (status: SocialState['status']): SocialState => ({ status, me: null, friends: [], requests: [], sent: [], mail: [] });

export class Social implements SocialApi {
  state: SocialState;
  private readonly changes = new Signal<SocialState>();
  private readonly mails = new Signal<PartyMail>();
  private readonly asks = new Signal<FriendRequest>();
  onChange = this.changes.on;
  onMail = this.mails.on;
  onRequest = this.asks.on;

  private presence: FriendPresence = 'camp';
  private partySize = 0;
  private eager = false;
  private nextSync = Infinity;
  private running: Promise<void> | null = null;
  private failures = 0;
  /** Friends this player has asked to join, until when. */
  private readonly asked = new Map<string, number>();
  private readonly told = new Set<string>();
  private disposed = false;

  constructor(private readonly backend: SocialBackend | null, private readonly storage: NetStorage | null, private readonly now: () => number) {
    this.state = empty(backend ? 'signedOut' : 'notSetUp');
  }

  get known(): boolean {
    return this.backend !== null && this.storage?.getItem(KNOWN_KEY) === '1';
  }

  private set(state: SocialState): void {
    if (this.disposed) return;
    this.state = state;
    this.changes.emit(state);
  }

  private need(): SocialBackend {
    if (!this.backend) throw new NetError('notSetUp');
    if (!this.state.me) throw new NetError('failed', 'not signed in');
    return this.backend;
  }

  async signIn(name: string): Promise<Profile> {
    if (!this.backend) throw new NetError('notSetUp');
    if (checkName(name) !== null) throw new NetError('badName');
    if (this.state.status === 'connecting') throw new NetError('busy');
    this.set({ ...this.state, status: 'connecting' });
    try {
      await this.backend.signIn(tidyName(name));
      this.storage?.setItem(KNOWN_KEY, '1');
      await this.sync();
      if (!this.state.me) throw new NetError('failed');
      return this.state.me;
    } catch (error) {
      this.set(empty('signedOut'));
      throw error;
    }
  }

  async rename(name: string): Promise<Profile> {
    const backend = this.need();
    if (checkName(name) !== null) throw new NetError('badName');
    await backend.rename(tidyName(name));
    await this.refresh();
    return this.state.me!;
  }

  async addFriend(code: string): Promise<'sent' | 'friends'> {
    const backend = this.need();
    const clean = readCode(code, FRIEND_CODE_LENGTH);
    if (!clean || clean === this.state.me?.friendCode) throw new NetError('badCode');
    const answer = await backend.addFriend(clean);
    await this.refresh();
    return answer;
  }

  private async act(work: (backend: SocialBackend) => Promise<void>): Promise<void> {
    await work(this.need());
    await this.refresh();
  }
  answerRequest(id: string, accept: boolean): Promise<void> {
    return this.act((b) => b.answerRequest(id, accept));
  }
  removeFriend(id: string): Promise<void> {
    return this.act((b) => b.removeFriend(id));
  }
  block(id: string): Promise<void> {
    return this.act((b) => b.block(id));
  }
  async report(id: string, reason: ReportReason): Promise<void> {
    await this.need().report(id, reason);
  }

  async invite(friendId: string, roomCode: string): Promise<void> {
    const code = readCode(roomCode, ROOM_CODE_LENGTH);
    if (!code) throw new NetError('badCode');
    await this.need().sendMail(friendId, 'invite', code);
  }

  async askToJoin(friendId: string): Promise<void> {
    await this.need().sendMail(friendId, 'joinRequest', '');
    this.asked.set(friendId, this.now() + SOCIAL.mailMinutes * 60_000);
    this.nextSync = Math.min(this.nextSync, this.now() + SOCIAL.eagerMs);
  }

  async acceptMail(id: string, roomCode?: string): Promise<string> {
    const backend = this.need();
    const mail = this.state.mail.find((m) => m.id === id);
    if (!mail || mail.expiresAt <= this.now()) throw new NetError('inviteExpired');
    const room = mail.kind === 'invite' ? mail.roomCode : readCode(roomCode ?? '', ROOM_CODE_LENGTH);
    if (!room) throw new NetError('badCode');
    if (mail.kind === 'joinRequest') await backend.sendMail(mail.from.id, 'invite', room);
    this.forget(id);
    // The room is what matters; an old note expires by itself.
    await backend.dropMail(id).catch(() => undefined);
    return room;
  }

  async declineMail(id: string): Promise<void> {
    const backend = this.need();
    this.forget(id);
    await backend.dropMail(id);
  }

  private forget(id: string): void {
    this.set({ ...this.state, mail: this.state.mail.filter((m) => m.id !== id) });
  }

  setPresence(presence: FriendPresence, partySize: number): void {
    if (presence === this.presence && partySize === this.partySize) return;
    this.presence = presence;
    this.partySize = partySize;
    if (this.state.me) this.nextSync = Math.min(this.nextSync, this.now() + 1_000);
  }

  watch(on: boolean): void {
    this.eager = on;
    if (on && this.state.me) this.nextSync = Math.min(this.nextSync, this.now());
  }

  async refresh(): Promise<void> {
    this.need();
    // One that is under way may have begun before the change that this call is about.
    if (this.running) await this.running.catch(() => undefined);
    await this.sync();
  }

  private sync(): Promise<void> {
    this.running ??= this.fetch().finally(() => (this.running = null));
    return this.running;
  }

  private async fetch(): Promise<void> {
    try {
      const got = await this.backend!.sync(this.presence, this.partySize);
      if (this.disposed) return;
      this.failures = 0;
      this.schedule();
      this.take(got);
    } catch (error) {
      this.failures++;
      this.schedule();
      if (this.state.me) this.set({ ...this.state, status: 'offline' });
      throw error;
    }
  }

  private schedule(): void {
    const waiting = [...this.asked.values()].some((until) => until > this.now());
    const pause = this.presence === 'run' ? SOCIAL.runMs : this.eager || waiting ? SOCIAL.eagerMs : SOCIAL.campMs;
    this.nextSync = this.now() + pause * Math.min(8, 2 ** this.failures);
  }

  private take(got: SocialSnapshot): void {
    const now = this.now();
    const mail = got.mail.map(({ secondsLeft, ...m }): PartyMail => ({ ...m, expiresAt: now + secondsLeft * 1000, asked: m.kind === 'invite' && (this.asked.get(m.from.id) ?? 0) > now }));
    this.set({ status: got.me ? 'ready' : 'signedOut', me: got.me, friends: got.friends, requests: got.requests, sent: got.sent, mail });
    for (const m of mail) {
      if (this.told.has(m.id)) continue;
      this.told.add(m.id);
      if (m.asked) this.asked.delete(m.from.id);
      this.mails.emit(m);
    }
    for (const r of got.requests) {
      if (this.told.has(`f${r.id}`)) continue;
      this.told.add(`f${r.id}`);
      this.asks.emit(r);
    }
  }

  /** Once per frame. */
  update(): void {
    if (!this.state.me || this.disposed) return;
    const now = this.now();
    if (this.state.mail.some((m) => m.expiresAt <= now)) this.set({ ...this.state, mail: this.state.mail.filter((m) => m.expiresAt > now) });
    if (now >= this.nextSync && !this.running) this.sync().catch(() => undefined);
  }

  async deleteAccount(): Promise<void> {
    const next = this.nextSync;
    // Nothing may be asked in the name of someone who is just being deleted.
    this.nextSync = Infinity;
    try {
      await this.need().deleteAccount();
    } catch (error) {
      this.nextSync = next;
      throw error;
    }
    this.storage?.removeItem(KNOWN_KEY);
    this.set(empty('signedOut'));
  }

  dispose(): void {
    this.disposed = true;
    this.changes.clear();
    this.mails.clear();
    this.asks.clear();
  }
}

// ---------------------------------------------------------------- in memory, for tests and for trying the screens

interface Person {
  id: string;
  name: string;
  code: string;
  presence: FriendPresence;
  partySize: number;
  seen: number;
}

/** Plays the part of the database for any number of `MemorySocialBackend`s. */
export class MemorySocialWorld {
  readonly people = new Map<string, Person>();
  /** 'a>b': a has asked b; 'a=b' with a < b: friends. */
  readonly links = new Set<string>();
  readonly blocks = new Set<string>();
  readonly reports: { by: string; about: string; reason: ReportReason }[] = [];
  mail: { id: string; to: string; from: string; kind: 'invite' | 'joinRequest'; room: string; until: number }[] = [];
  private serial = 0;

  constructor(readonly now: () => number, private readonly random: RandomBytes) {}

  nextId(): string {
    return `p${++this.serial}`;
  }
  code(): string {
    return makeCode(FRIEND_CODE_LENGTH, this.random);
  }
  friends(a: string, b: string): boolean {
    return this.links.has(pair(a, b));
  }
}
const pair = (a: string, b: string) => (a < b ? `${a}=${b}` : `${b}=${a}`);

export class MemorySocialBackend implements SocialBackend {
  id = '';
  /** Makes every call fail, as without a network. */
  offline = false;
  constructor(private readonly world: MemorySocialWorld) {}

  private async me(): Promise<Person> {
    await Promise.resolve();
    if (this.offline) throw new NetError('offline');
    const me = this.world.people.get(this.id);
    if (!me) throw new NetError('failed');
    return me;
  }

  async signIn(name: string): Promise<void> {
    if (this.offline) throw new NetError('offline');
    if (!this.id) this.id = this.world.nextId();
    const old = this.world.people.get(this.id);
    if (old) old.name = name;
    else this.world.people.set(this.id, { id: this.id, name, code: this.world.code(), presence: 'online', partySize: 0, seen: this.world.now() });
  }
  async rename(name: string): Promise<void> {
    (await this.me()).name = name;
  }
  async sync(presence: FriendPresence, partySize: number): Promise<SocialSnapshot> {
    const me = await this.me();
    const { world } = this;
    Object.assign(me, { presence, partySize, seen: world.now() });
    const out: SocialSnapshot = { me: { name: me.name, friendCode: me.code }, friends: [], requests: [], sent: [], mail: [] };
    for (const p of world.people.values()) {
      const who = { id: p.id, name: p.name, friendCode: p.code };
      if (world.friends(me.id, p.id)) {
        const here = world.now() - p.seen < SOCIAL.offlineMs;
        out.friends.push({ ...who, presence: here ? p.presence : 'offline', partySize: here ? p.partySize : 0 });
      }
      if (world.links.has(`${p.id}>${me.id}`)) out.requests.push({ id: p.id, from: who });
      if (world.links.has(`${me.id}>${p.id}`)) out.sent.push({ id: p.id, name: p.name });
    }
    for (const m of world.mail) {
      if (m.to === me.id && m.until > world.now()) out.mail.push({ id: m.id, kind: m.kind, from: { id: m.from, name: world.people.get(m.from)?.name ?? '' }, roomCode: m.room, secondsLeft: (m.until - world.now()) / 1000 });
    }
    return out;
  }
  async addFriend(code: string): Promise<'sent' | 'friends'> {
    const me = await this.me();
    const { world } = this;
    const other = [...world.people.values()].find((p) => p.code === code);
    if (!other || world.blocks.has(`${other.id}>${me.id}`) || world.blocks.has(`${me.id}>${other.id}`)) throw new NetError('notFound');
    if (world.friends(me.id, other.id)) return 'friends';
    if (world.links.delete(`${other.id}>${me.id}`)) {
      world.links.add(pair(me.id, other.id));
      return 'friends';
    }
    world.links.add(`${me.id}>${other.id}`);
    return 'sent';
  }
  async answerRequest(id: string, accept: boolean): Promise<void> {
    const me = await this.me();
    if (!this.world.links.delete(`${id}>${me.id}`)) throw new NetError('notFound');
    if (accept) this.world.links.add(pair(id, me.id));
  }
  async removeFriend(id: string): Promise<void> {
    const me = await this.me();
    for (const link of [pair(me.id, id), `${me.id}>${id}`, `${id}>${me.id}`]) this.world.links.delete(link);
  }
  async block(id: string): Promise<void> {
    const me = await this.me();
    await this.removeFriend(id);
    this.world.blocks.add(`${me.id}>${id}`);
    this.world.mail = this.world.mail.filter((m) => !(m.to === me.id && m.from === id));
  }
  async report(id: string, reason: ReportReason): Promise<void> {
    this.world.reports.push({ by: (await this.me()).id, about: id, reason });
  }
  async sendMail(to: string, kind: 'invite' | 'joinRequest', room: string): Promise<void> {
    const me = await this.me();
    const { world } = this;
    if (!world.friends(me.id, to)) throw new NetError('notFriends');
    world.mail = world.mail.filter((m) => !(m.to === to && m.from === me.id && m.kind === kind));
    world.mail.push({ id: world.nextId(), to, from: me.id, kind, room, until: world.now() + SOCIAL.mailMinutes * 60_000 });
  }
  async dropMail(id: string): Promise<void> {
    const me = await this.me();
    this.world.mail = this.world.mail.filter((m) => !(m.id === id && m.to === me.id));
  }
  async deleteAccount(): Promise<void> {
    const me = await this.me();
    const { world } = this;
    world.people.delete(me.id);
    for (const l of [...world.links]) if (l.split(/[=>]/).includes(me.id)) world.links.delete(l);
    world.mail = world.mail.filter((m) => m.to !== me.id && m.from !== me.id);
    this.id = '';
  }
}
