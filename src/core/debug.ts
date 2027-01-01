import { REALISM_LAYERS, type QualityTier, type RealismLayer, type RouteId } from './types';

/**
 * Options read from the page address, for development and automated checks.
 *   ?debug=1            expose the game context as window.__shikhar
 *   ?autostart=route1   skip the menus and start a run on that route
 *   ?seed=1234          fixed run seed
 *   ?quality=low        force a quality tier
 *   ?layers=none        turn all 12 realism layers off
 *   ?layers=hdriSky,softShadows   only these layers on
 *   ?god=1              the hero takes no damage
 *   ?mute=1             no audio
 *   ?scene=camp         open straight on the camp
 *   ?coop=host&room=TEST01   two windows of one browser play together, without menus or internet;
 *   ?coop=join&room=TEST01   both addresses need the room. &party=3 waits for three players
 */
export interface DebugOptions {
  enabled: boolean;
  autostart: RouteId | null;
  seed: number | null;
  quality: QualityTier | null;
  /** Null means the default (all on). */
  layers: RealismLayer[] | null;
  god: boolean;
  mute: boolean;
  scene: 'camp' | null;
  coop: { role: 'host' | 'join'; room: string; players: number } | null;
}

export function parseDebugOptions(search: string): DebugOptions {
  const params = new URLSearchParams(search);
  const quality = params.get('quality');
  const layersParam = params.get('layers');
  let layers: RealismLayer[] | null = null;
  if (layersParam !== null) {
    layers =
      layersParam === 'none'
        ? []
        : layersParam === 'all'
          ? [...REALISM_LAYERS]
          : (layersParam.split(',').filter((name) => (REALISM_LAYERS as readonly string[]).includes(name)) as RealismLayer[]);
  }
  const autostart = params.get('autostart');
  const seed = params.get('seed');
  const role = params.get('coop');
  const room = (params.get('room') ?? '').toUpperCase();
  // Both words are needed, and the room in full: no ordinary link can lead here.
  const coop = (role === 'host' || role === 'join') && /^[A-Z0-9]{6}$/.test(room)
    ? { role, room, players: Math.max(2, Math.min(4, Math.floor(Number(params.get('party'))) || 2)) } as const
    : null;
  return {
    enabled: coop !== null || params.has('debug') || params.has('autostart') || params.has('layers'),
    autostart: autostart && /^route[1-5]$/.test(autostart) ? (autostart as RouteId) : null,
    seed: seed !== null && Number.isFinite(Number(seed)) ? Number(seed) >>> 0 : null,
    quality: quality === 'low' || quality === 'medium' || quality === 'high' ? quality : null,
    layers,
    god: params.get('god') === '1',
    mute: params.get('mute') === '1',
    scene: params.get('scene') === 'camp' ? 'camp' : null,
    coop,
  };
}
