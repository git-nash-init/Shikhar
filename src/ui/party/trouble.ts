/** What to say when something goes wrong, and the way forward. Pure, for tests. */
import type { NetErrorCode } from '../../net';

/** A button under the message. `retry` is only offered when there is something to do again. */
export type Way = 'retry' | 'room' | 'local' | 'reload' | 'fix' | 'own' | 'newCode';

export interface Trouble {
  key: string;
  ways: readonly Way[];
}

const WAYS: Record<NetErrorCode, readonly Way[]> = {
  notSetUp: ['local'],
  offline: ['retry', 'local'],
  serviceBusy: ['retry', 'local'],
  noWebRtc: ['room'],
  roomNotFound: ['fix', 'retry'],
  roomFull: ['own', 'retry'],
  roomInRun: ['retry', 'own'],
  codeTaken: ['retry'],
  versionMismatch: ['reload'],
  removedByHost: ['own'],
  badCode: ['fix'],
  badInvite: ['fix'],
  inviteExpired: ['newCode'],
  noLocalNetwork: ['retry', 'room'],
  timeout: ['retry'],
  connectionLost: ['retry'],
  hostLeft: ['own'],
  flooding: ['retry'],
  worldMismatch: ['reload'],
  badName: ['fix'],
  notFriends: [],
  notFound: ['fix'],
  blocked: [],
  rateLimited: [],
  busy: ['retry'],
  failed: ['retry'],
};

/** `local`: it happened between two phones without the internet, where a room code is the other way round. */
export function troubleFor(code: NetErrorCode, local = false): Trouble {
  if (local && (code === 'timeout' || code === 'connectionLost' || code === 'failed')) return { key: 'party.err.timeoutLocal', ways: ['retry', 'room'] };
  return { key: `party.err.${code}`, ways: WAYS[code] };
}

/** The code of a NetError, whatever module instance it came from. */
export function codeOf(error: unknown): NetErrorCode {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code in WAYS ? (code as NetErrorCode) : 'failed';
}
