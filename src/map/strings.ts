/** The map's own words. Names of places, routes and dangers come from the modules that own them. */
import type { I18n } from '../core/i18n';

const TABLE: Record<string, [en: string, hi: string]> = {
  'map.title': ['Route map', 'रास्ते का नक्शा'],
  'map.open': ['Open the map', 'नक्शा खोलें'],
  'map.close': ['Close the map', 'नक्शा बंद करें'],
  'map.centre': ['Centre on me', 'मुझे बीच में दिखाएँ'],
  'map.whole': ['Whole route', 'पूरा रास्ता'],
  'map.metres': ['{n} m', '{n} मी'],
  'map.toCheckpoint': ['{n} m to the next checkpoint', 'अगला पड़ाव {n} मी दूर'],
  'map.walked': ['Walked', 'तय किया'],
  'map.left': ['To go', 'बाकी'],
  'map.time': ['Time', 'समय'],
  'map.health': ['Health', 'सेहत'],
  'map.warmth': ['Warmth', 'गरमाहट'],
  'map.start': ['Base camp', 'बेस कैंप'],
  'map.goal': ['The pass', 'दर्रा'],
  'map.keeper': ['Keeper of the pass', 'दर्रे का रखवाला'],
  'map.checkpoint': ['Checkpoint {n}', 'पड़ाव {n}'],
  'map.you': ['You', 'आप'],
  'map.lastFall': ['Your last fall', 'पिछली बार यहाँ गिरे'],
  'map.down': ['{name}: needs help', '{name}: मदद चाहिए'],
  'map.bridge': ['Rope bridge', 'रस्सी का पुल'],
  'map.ford': ['Ford', 'नदी पार'],
  'map.ruin': ['Ruins', 'खंडहर'],
  'map.cave': ['Cave', 'गुफा'],
  'map.fire': ['Campfire', 'अलाव'],
  'map.lake': ['Frozen lake', 'जमी झील'],
  'map.piece.avalancheChase': ['Avalanche slope', 'हिमस्खलन की ढलान'],
  'map.piece.stampede': ['Yak herd', 'याक का झुंड'],
  'map.piece.bridgeCollapse': ['Broken bridge', 'टूटा पुल'],
  'map.piece.rockslide': ['Rockslide', 'चट्टानें गिरीं'],
  'map.piece.blizzardFront': ['Blizzard', 'बर्फ़ीला तूफ़ान'],
  'map.piece.iceBreakup': ['Breaking ice', 'टूटती बर्फ़'],
};

export function mapStrings(language: 'en' | 'hi'): Record<string, string> {
  const at = language === 'hi' ? 1 : 0;
  return Object.fromEntries(Object.entries(TABLE).map(([key, value]) => [key, value[at]]));
}

export function registerMapStrings(i18n: I18n): void {
  i18n.register('en', mapStrings('en'));
  i18n.register('hi', mapStrings('hi'));
}
