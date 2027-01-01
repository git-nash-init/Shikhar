/**
 * Online settings. Both Supabase values are public by design: the publishable key only lets a
 * player do what the row-level security rules in `supabase/migrations/` allow. NEVER put a
 * secret or service-role key here.
 *
 * A build can use another project with VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.
 * If either is empty (also when set to nothing on purpose), nothing online is loaded or
 * contacted and every online feature answers 'notSetUp'.
 */
export const NET_CONFIG = {
  supabaseUrl: ((import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? 'https://flyjwpzzwfpbtzdtfjzm.supabase.co').trim(),
  supabaseKey: ((import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ?? 'sb_publishable_pV85tUdy8uTHGkbesII3Jg_foBLNeae').trim(),
  /** Where an invite link points. Capitals matter here: GitHub answers any other spelling with 404. */
  inviteBaseUrl: 'https://git-nash-init.github.io/Shikhar/',
  /** Public STUN servers: they tell a player their own outside address, nothing else. */
  iceServers: [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }] as RTCIceServer[],
};

/** Raised whenever peers of the old and the new build can no longer understand each other. */
export const PROTOCOL_VERSION = 2;
export const MAX_PLAYERS = 4;

export const TIMING = {
  /** A direct connection gets this long before the relay carries the traffic. */
  directTimeoutMs: 5_000,
  /** A direct path that goes quiet for this long is replaced by the relay. */
  directSilenceMs: 2_500,
  /** Nothing heard for this long: the player is shown as away and the rejoin clock starts. */
  dropMs: 6_000,
  /** How long a seat is kept for a player who dropped during a run. */
  rejoinMs: 30_000,
  /** How long guests wait for a silent host before the run ends for them. */
  hostLostMs: 12_000,
  countdownMs: 3_000,
  /** Building the world on a slow phone takes a while. */
  loadTimeoutMs: 60_000,
  /** Between "everyone has loaded" and the first moment of play. */
  goDelayMs: 600,
  joinTimeoutMs: 15_000,
  /** Local mode: someone has to scan a code in between. */
  localJoinMs: 180_000,
} as const;

/** How often friends, requests and invitations are fetched. No open connection is needed for them. */
export const SOCIAL = {
  campMs: 8_000,
  /** The friends panel is open or an answer is awaited. */
  eagerMs: 4_000,
  runMs: 60_000,
  /** Not seen for this long: offline. The database uses the same number. */
  offlineMs: 90_000,
  mailMinutes: 2,
} as const;

export interface RateProfile {
  /** Hero states a guest sends per second. */
  hero: number;
  /** Snapshots a host sends per second. */
  snapshot: number;
  /** How many of those carry creatures. */
  creature: number;
  /** Pause between acknowledgement-only packets. */
  ackMs: number;
  /** An unacknowledged message is sent again after this long. */
  resendMs: number;
  /** A changed field is repeated for this long, so that one lost packet does no harm. */
  repeatMs: number;
}

export const RATES: Record<'direct' | 'relay', RateProfile> = {
  direct: { hero: 15, snapshot: 15, creature: 10, ackMs: 100, resendMs: 900, repeatMs: 320 },
  relay: { hero: 4, snapshot: 5, creature: 5, ackMs: 250, resendMs: 1_300, repeatMs: 650 },
};

/** Messages per second that a client may put on the relay: one host and up to three guests stay under 15. */
export const RELAY_RATE = { host: 5, guest: 4, guestFull: 3 } as const;

export const LIMITS = {
  /** Largest packet accepted from anyone. */
  packetBytes: 4_096,
  /** Packets are filled up to about this size. */
  packetTarget: 1_100,
  messageBytes: 900,
  packetsPerSecond: 120,
  bytesPerSecond: 64_000,
  /** This many malformed messages within ten seconds end the connection. */
  badMessages: 20,
  creatures: 24,
  movers: 16,
  /** Creatures further than this from every player are not sent. */
  interestMetres: 75,
} as const;
