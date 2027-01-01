/** Names, codes and links: everything a player types or sees. */
import { NET_CONFIG } from './config';

/** No vowels (so no words), and nothing that can be mistaken for something else. */
export const CODE_ALPHABET = 'BCDFGHJKMNPQRSTVWXZ23456789';
export const ROOM_CODE_LENGTH = 6;
export const FRIEND_CODE_LENGTH = 8;

export type RandomBytes = (n: number) => Uint8Array;

export const secureRandom: RandomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

export function makeCode(length: number, random: RandomBytes = secureRandom): string {
  const n = CODE_ALPHABET.length;
  const limit = 256 - (256 % n);
  let out = '';
  while (out.length < length) {
    for (const byte of random(length * 2)) {
      // Rejecting the uneven top keeps every letter equally likely.
      if (byte < limit && out.length < length) out += CODE_ALPHABET[byte % n];
    }
  }
  return out;
}

/** What a player typed or pasted, as a code of `length`, or null. Forgives spaces, dashes and lower case. */
export function readCode(text: string, length: number): string | null {
  const code = text.toUpperCase().replace(/[\s\-–—_.]/g, '');
  if (code.length !== length) return null;
  for (const c of code) if (!CODE_ALPHABET.includes(c)) return null;
  return code;
}

/** 'BCDFGH' as 'BCD-FGH', which is easier to read aloud. */
export function showCode(code: string): string {
  const half = code.length / 2;
  return `${code.slice(0, half)}-${code.slice(half)}`;
}

export function inviteLink(code: string, base = NET_CONFIG.inviteBaseUrl): string {
  const url = new URL(base);
  url.searchParams.set('join', code);
  return url.toString();
}

/** The room code in an invite link (web, or the app's own `shikhar://join?code=`), in a message that contains one, or typed on its own. */
export function readInvite(text: string): string | null {
  const inLink = /[?&]join=([^&#\s]+)/i.exec(text) ?? /shikhar:\/\/join\/?\?(?:[^#\s]*&)?code=([^&#\s]+)/i.exec(text);
  return readCode(inLink ? inLink[1] : text, ROOM_CODE_LENGTH);
}

// ---------------------------------------------------------------- names

export const NAME_MIN = 2;
export const NAME_MAX = 16;
/** 16 characters of Devanagari take three bytes each. */
export const NAME_MAX_BYTES = 48;
/** Latin letters, Devanagari letters with their signs, digits of both, single spaces. */
const NAME_SHAPE = /^[A-Za-z0-9\u0900-\u0963\u0966-\u096F\u0971-\u097F]+( [A-Za-z0-9\u0900-\u0963\u0966-\u096F\u0971-\u097F]+)*$/;

/**
 * Small on purpose: a filter for the obvious, not a judge. Longer words match anywhere in a
 * name; short ones only as a whole word, so that ordinary names are not refused.
 */
const BLOCKED_ANYWHERE = [
  'fuck', 'bitch', 'cunt', 'nigger', 'nigga', 'faggot', 'whore', 'pussy', 'asshole', 'bastard', 'hitler', 'terrorist',
  'chutiya', 'chutiye', 'madarchod', 'maderchod', 'behenchod', 'bhenchod', 'bhosdi', 'bhosdike', 'chinki',
  'चूतिया', 'चुतिया', 'मादरचोद', 'बहनचोद', 'भोसड़ी', 'भोसडी', 'गांडू', 'गाण्डू', 'हरामज़ादा', 'चिंकी',
];
const BLOCKED_WORDS = ['ass', 'sex', 'rape', 'rapist', 'dick', 'cock', 'slut', 'shit', 'fag', 'kkk', 'nazi', 'porn', 'gandu', 'gaandu', 'randi', 'harami', 'kamina', 'kamine', 'lund', 'loda', 'lauda', 'bhosda', 'chut', 'saala', 'kutta', 'kutti', 'चूत', 'गांड', 'रंडी', 'रण्डी', 'हरामी', 'लौड़ा', 'लंड', 'लण्ड', 'झाट', 'कुत्ता', 'कुतिया', 'admin', 'moderator', 'google'];

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b' };

export type NameProblem = 'tooShort' | 'tooLong' | 'letters' | 'blocked';

export function tidyName(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim();
}

/** Null when the (tidied) name may be used. */
export function checkName(text: string): NameProblem | null {
  const name = tidyName(text);
  const length = [...name].length;
  if (length < NAME_MIN) return 'tooShort';
  if (length > NAME_MAX) return 'tooLong';
  if (!NAME_SHAPE.test(name)) return 'letters';
  const plain = name.toLowerCase().replace(/[0-9]/g, (d) => LEET[d] ?? d);
  const joined = plain.replace(/ /g, '');
  // NFC keeps the nukta letters apart from their plain forms; compare without the dot too.
  const bare = joined.normalize('NFD').replace(/\u093C/g, '');
  const squeezed = joined.replace(/(.)\1+/g, '$1');
  for (const word of BLOCKED_ANYWHERE) {
    const w = word.normalize('NFD').replace(/\u093C/g, '');
    if (bare.includes(w) || squeezed.includes(w.replace(/(.)\1+/g, '$1'))) return 'blocked';
  }
  for (const part of [...plain.split(' '), ...name.toLowerCase().split(' '), joined]) if (BLOCKED_WORDS.includes(part)) return 'blocked';
  return null;
}

/** A name for a player whose own cannot be shown. */
export function safeName(text: string, slot: number): string {
  const name = tidyName(text);
  return checkName(name) === null ? name : `Climber ${slot + 1}`;
}

export function fnv32(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}
