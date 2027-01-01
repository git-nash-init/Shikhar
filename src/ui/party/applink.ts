/**
 * Invitation links and the Android app. On the phone: a tapped `shikhar://join?code=CODE` opens the
 * app, and what came in is kept until the player is at the title or at camp. On the web: the address
 * that hands an invitation over to the app. Always loaded, so nothing here may touch the network code.
 */
import { Capacitor } from '@capacitor/core';
import type { GameState } from '../../core/types';

/** Only whether the link is meant for this. The code in it is checked where it is used (`readInvite`). */
export const isRoomLink = (url: string): boolean => /^shikhar:\/\/join\/?\?/i.test(url);

/** `join`: straight in, like the same link on the web. `offer`: ask first, the moment has passed. */
export type HowToJoin = 'join' | 'offer';

/** Keeps the last link that came in until it can be used. Never during a run or its results. */
export class LinkDesk {
  private held: { url: string; how: HowToJoin } | null = null;

  constructor(private readonly deliver: (url: string, how: HowToJoin) => void) {}

  arrived(url: string, how: HowToJoin, state: GameState): void {
    this.held = { url, how };
    this.look(state);
  }

  /** Once per frame. */
  look(state: GameState): void {
    const { held } = this;
    if (!held) return;
    if (state === 'menu' || state === 'camp') {
      this.held = null;
      this.deliver(held.url, held.how);
    } else if (state !== 'boot') held.how = 'offer';
  }
}

interface LinkPort {
  getLaunchUrl(): Promise<{ url: string } | undefined>;
  addListener(event: 'appUrlOpen', heard: (data: { url: string }) => void): Promise<unknown>;
}
const plugin = async (): Promise<LinkPort> => {
  const { App } = await import('@capacitor/app');
  // Wrapped: the plugin answers to every name, also to `then`.
  return { getLaunchUrl: () => App.getLaunchUrl(), addListener: (event, heard) => App.addListener(event, heard) };
};

const LAUNCH_KEY = 'shikhar.link.launch';
/** Android reports the link that started the app in both ways, the second one within this time. */
const TWICE_MS = 3_000;

/** Hears of every invitation link that opens the app. Does nothing, and loads nothing, outside it. */
export async function hearLinks(
  heard: (url: string, how: HowToJoin) => void,
  { native = Capacitor.isNativePlatform(), load = plugin, storage = null as Pick<Storage, 'getItem' | 'setItem'> | null, now = () => performance.now() } = {},
): Promise<void> {
  if (!native) return;
  const app = await load();
  const launch = (await app.getLaunchUrl())?.url ?? '';
  if (isRoomLink(launch)) {
    // The phone names the same link again after a reload, or when it brings the game back from
    // memory days later. That room is most likely gone: ask instead of going in.
    let again = false;
    try {
      again = storage?.getItem(LAUNCH_KEY) === launch;
      storage?.setItem(LAUNCH_KEY, launch);
    } catch {
      // No storage: each start counts as the first.
    }
    heard(launch, again ? 'offer' : 'join');
  }
  const until = now() + TWICE_MS;
  await app.addListener('appUrlOpen', ({ url }) => {
    if (isRoomLink(url) && !(url === launch && now() < until)) heard(url, 'join');
  });
}

// ---------------------------------------------------------------- on the web

/**
 * Whether this browser may have the app beside it. Not the browsers inside other apps ("wv"): most
 * of them answer such an address with an error page.
 */
export const offersApp = (ua: string, framed: boolean, native: boolean): boolean => !native && !framed && /Android/i.test(ua) && !/;\s*wv\)/i.test(ua);

/** Opens the app, or, where it is not installed, the same invitation on the web again. */
export function appLink(code: string, page: string): string {
  const back = new URL(page);
  back.search = back.hash = '';
  back.searchParams.set('join', code);
  return `intent://join?code=${encodeURIComponent(code)}#Intent;scheme=shikhar;S.browser_fallback_url=${encodeURIComponent(back.toString())};end`;
}

const TRIED_KEY = 'shikhar.link.tried';
/** The link to the app was tapped. Without the app this same page opens again at once. */
export function markTried(storage: Pick<Storage, 'setItem'>, wall = Date.now()): void {
  storage.setItem(TRIED_KEY, String(wall));
}
/** This page was opened because the app is not there: no use in offering it again. */
export function cameBack(storage: Pick<Storage, 'getItem'>, opened = performance.timeOrigin): boolean {
  const after = opened - Number(storage.getItem(TRIED_KEY) ?? NaN);
  return after > -1_000 && after < 8_000;
}
