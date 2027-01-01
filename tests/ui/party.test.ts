import { describe, expect, it } from 'vitest';
import { bandFor, type BandInput } from '../../src/ui/party/hud';
import { PARTY_STRINGS } from '../../src/ui/party/strings';
import { codeOf, troubleFor } from '../../src/ui/party/trouble';
import { NetError, type NetErrorCode } from '../../src/net/types';

const CODES: NetErrorCode[] = [
  'notSetUp', 'offline', 'serviceBusy', 'noWebRtc', 'roomNotFound', 'roomFull', 'roomInRun', 'codeTaken', 'versionMismatch', 'removedByHost', 'badCode', 'badInvite', 'inviteExpired',
  'noLocalNetwork', 'timeout', 'connectionLost', 'hostLeft', 'flooding', 'worldMismatch', 'badName', 'notFriends', 'notFound', 'blocked', 'rateLimited', 'busy', 'failed',
];
const { en, hi } = PARTY_STRINGS;

describe('what the party screens say', () => {
  it('has every line in both languages, with the same blanks', () => {
    expect(Object.keys(hi).sort()).toEqual(Object.keys(en).sort());
    const blanks = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const key of Object.keys(en)) {
      expect(hi[key], key).toBeTruthy();
      expect(blanks(hi[key]), key).toEqual(blanks(en[key]));
    }
  });

  it('has a message and a way on for every failure', () => {
    for (const code of CODES) {
      for (const local of [false, true]) {
        const { key, ways } = troubleFor(code, local);
        expect(en[key], key).toBeTruthy();
        // "Try again" comes with the small strings that are always loaded.
        for (const way of ways) if (way !== 'retry') expect(en[`party.way.${way}`], way).toBeTruthy();
      }
    }
  });

  it('offers a room code when two phones in one room do not find each other', () => {
    expect(troubleFor('timeout', true).ways).toContain('room');
    expect(troubleFor('timeout', false).ways).toContain('retry');
  });

  it('reads the reason from any error', () => {
    expect(codeOf(new NetError('roomFull'))).toBe('roomFull');
    expect(codeOf(new Error('x'))).toBe('failed');
    expect(codeOf(null)).toBe('failed');
  });
});

describe('the band in a shared run', () => {
  const hero = (slot: 0 | 1 | 2 | 3, x: number, down = false, reviveProgress = 0, fresh = true) => ({ slot, x, z: 0, down, reviveProgress, fresh });
  const band = (over: Partial<BandInput>) => bandFor({ down: false, ownRevive: 0, hostSilent: false, x: 0, z: 0, heroes: [], nameOf: (s) => `P${s}`, ...over });

  it('is empty while everyone stands', () => {
    expect(band({ heroes: [hero(1, 3)] })).toEqual({ kind: 'none' });
  });
  it('points to the nearest one who is down', () => {
    expect(band({ heroes: [hero(1, 30, true), hero(2, 8, true, 0.5), hero(3, 1)] })).toMatchObject({ kind: 'help', name: 'P2', metres: 8, progress: 0.5 });
  });
  it('leaves out whoever is not heard from', () => {
    expect(band({ heroes: [hero(1, 3, true, 0, false)] })).toEqual({ kind: 'none' });
  });
  it('tells the one who is down that help can come, and who helps', () => {
    expect(band({ down: true, heroes: [hero(1, 20)] })).toMatchObject({ kind: 'down', helper: null, near: true });
    expect(band({ down: true, ownRevive: 0.3, heroes: [hero(1, 2)] })).toMatchObject({ kind: 'down', helper: 'P1', progress: 0.3 });
    expect(band({ down: true, heroes: [hero(1, 2, true)] })).toMatchObject({ near: false });
  });
  it('says when the host is silent, but helping comes first', () => {
    expect(band({ hostSilent: true })).toEqual({ kind: 'host' });
    expect(band({ hostSilent: true, heroes: [hero(1, 3, true)] })).toMatchObject({ kind: 'help' });
  });
});
