import { describe, expect, it, vi } from 'vitest';
import { appLink, cameBack, hearLinks, isRoomLink, LinkDesk, markTried, offersApp, type HowToJoin } from '../../src/ui/party/applink';
import { readInvite } from '../../src/net/text';
import type { GameState } from '../../src/core/types';

const LINK = 'shikhar://join?code=BCDFGH';
const memory = () => {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
};

describe('links that open the app', () => {
  it('knows its own links from any others', () => {
    for (const url of [LINK, 'SHIKHAR://join/?code=BCDFGH']) expect(isRoomLink(url), url).toBe(true);
    for (const url of ['', 'https://example.org/?join=BCDFGH', 'shikhar://other?code=BCDFGH', 'shikhar://joint?code=BCDFGH', `x ${LINK}`]) expect(isRoomLink(url), url).toBe(false);
  });

  const desk = () => {
    const out: [string, HowToJoin][] = [];
    return { out, desk: new LinkDesk((url, how) => out.push([url, how])) };
  };

  it('leads straight in from the title, from camp, and once the game has started', () => {
    for (const state of ['menu', 'camp'] as GameState[]) {
      const d = desk();
      d.desk.arrived(LINK, 'join', state);
      d.desk.look(state);
      expect(d.out).toEqual([[LINK, 'join']]);
    }
    const d = desk();
    d.desk.arrived(LINK, 'join', 'boot');
    expect(d.out).toEqual([]);
    d.desk.look('menu');
    expect(d.out).toEqual([[LINK, 'join']]);
  });

  it('waits for the end of a run, then only offers; the last link counts', () => {
    const d = desk();
    d.desk.arrived('shikhar://join?code=ZZZZZZ', 'join', 'run');
    for (const state of ['run', 'paused', 'run'] as GameState[]) d.desk.look(state);
    d.desk.arrived(LINK, 'join', 'run');
    for (const state of ['runOver', 'boot'] as GameState[]) d.desk.look(state);
    expect(d.out).toEqual([]);
    d.desk.look('camp');
    d.desk.look('camp');
    expect(d.out).toEqual([[LINK, 'offer']]);
  });

  it('loads and hears nothing outside the app', async () => {
    const load = vi.fn();
    await hearLinks(() => undefined, { native: false, load });
    expect(load).not.toHaveBeenCalled();
  });

  it('hears the link that started the app once, and later ones each time', async () => {
    const heard: [string, HowToJoin][] = [];
    const storage = memory();
    let now = 0;
    let tap = (_: string) => undefined as void;
    const start = (url?: string) => hearLinks((u, how) => heard.push([u, how]), {
      native: true, storage, now: () => now,
      load: async () => ({ getLaunchUrl: async () => (url ? { url } : undefined), addListener: async (_, fn) => void (tap = (u) => fn({ url: u })) }),
    });
    await start(LINK);
    tap(LINK); // Android's second report of the same tap
    expect(heard).toEqual([[LINK, 'join']]);
    now = 10_000;
    tap(LINK);
    tap('shikhar://elsewhere?code=BCDFGH');
    expect(heard).toEqual([[LINK, 'join'], [LINK, 'join']]);
    // A reload, or Android bringing the game back from memory, names the old link again.
    heard.length = 0;
    await start(LINK);
    expect(heard).toEqual([[LINK, 'offer']]);
    heard.length = 0;
    await start();
    expect(heard).toEqual([]);
  });
});

describe('from the web to the app', () => {
  const android = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
  it('is offered in Android browsers only', () => {
    expect(offersApp(android, false, false)).toBe(true);
    expect(offersApp(android, true, false)).toBe(false);
    expect(offersApp(android, false, true)).toBe(false);
    expect(offersApp(android.replace('Pixel 7', 'Pixel 7; wv'), false, false)).toBe(false);
    expect(offersApp('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1', false, false)).toBe(false);
    expect(offersApp('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0 Safari/537.36', false, false)).toBe(false);
  });
  it('names the room, and the same page for a phone without the app', () => {
    const link = appLink('BCDFGH', 'https://git-nash-init.github.io/Shikhar/?x=1#y');
    expect(link).toBe('intent://join?code=BCDFGH#Intent;scheme=shikhar;S.browser_fallback_url=https%3A%2F%2Fgit-nash-init.github.io%2FShikhar%2F%3Fjoin%3DBCDFGH;end');
    // What Android makes of it, and what the browser opens instead: both lead to the room.
    expect(readInvite(link.replace('intent:', 'shikhar:').split('#')[0])).toBe('BCDFGH');
    expect(readInvite(decodeURIComponent(/fallback_url=([^;]+);/.exec(link)![1]))).toBe('BCDFGH');
  });
  it('is not offered again on the page that opens when the app is missing', () => {
    const storage = memory();
    expect(cameBack(storage, 50_000)).toBe(false);
    markTried(storage, 50_000);
    expect(cameBack(storage, 50_400)).toBe(true);
    expect(cameBack(storage, 90_000)).toBe(false);
  });
});
