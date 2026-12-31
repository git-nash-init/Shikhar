/**
 * The thrill score: what the set pieces, cinematics, slow motion, hit-stops and
 * near misses should sound like, and when. It holds only state and timing; the
 * audio module gives it a way to make noise. Times are real seconds.
 */
import type { CreatureKind, GameEvents, SetPieceKind } from '../core/types';
import type { Cue } from './mapping';
import { SET_PIECE_TIMEOUT, SET_PIECES } from './setpieces';
import type { AnySfxId } from './sfx';

export type CinematicKind = GameEvents['thrill:cinematic']['kind'];

/** What the thrill score needs from whoever can actually play. */
export interface ThrillOutput {
  cue(id: AnySfxId, volume?: number, pitch?: number): void;
  /** Fades out ringing sounds. */
  stop(...ids: AnySfxId[]): void;
  dip(depth: number, seconds: number): void;
}

export interface ActiveSetPiece {
  kind: SetPieceKind;
  age: number;
}

export interface EndedSetPiece {
  kind: SetPieceKind;
  /** Seconds the bed takes to fade. */
  fade: number;
}

/** Seconds of hush before the boss is heard. */
export const BOSS_ROAR_AT = 1.5;

/** Ringing one-shots of the hazard system that a set piece replaces. */
export const COVERED_BY: Partial<Record<SetPieceKind, readonly AnySfxId[]>> = {
  avalancheChase: ['avalanche'],
  rockslide: ['rockfall'],
  bridgeCollapse: ['bridgeSnap'],
};

/** Creature cues that would break the hush before the boss. */
const VOICES: readonly AnySfxId[] = ['roar', 'stoneWake', 'growl', 'howl'];

export class ThrillScore {
  setPiece: ActiveSetPiece | null = null;
  /** Set once when a bed should stop; taken by the caller. */
  ended: EndedSetPiece | null = null;
  /** 0..1 muffled aftermath of being caught. */
  stunned = 0;
  /** 0..1 hush before a boss. */
  hush = 0;
  /** Real seconds since something dangerous last ended; large when nothing has. */
  sinceDanger = 999;
  private timeScale = 1;
  private slow = false;
  private cinematic: CinematicKind | null = null;
  private cinematicAge = 0;
  private cinematicSeconds = 0;
  private bossVoice: Cue | null = null;
  private roared = false;
  /** The boss's latest call, and how long ago it came. */
  private lastVoice: Cue | null = null;
  private lastVoiceAge = 0;

  constructor(private out: ThrillOutput) {}

  /** The multiplier looping layers and world effects should follow; hit-stops are ignored. */
  get scale(): number {
    return this.slow ? this.timeScale : 1;
  }

  /** While true the music waits: the hush before a boss, the air after it falls. */
  get musicHeld(): boolean {
    if (this.cinematic === 'bossIntro') return this.cinematicAge < BOSS_ROAR_AT;
    return this.cinematic === 'bossDown' && this.cinematicAge < 2.4;
  }

  get current(): CinematicKind | null {
    return this.cinematic;
  }

  /** Feed `ctx.feel.timeScale` once a frame. */
  time(scale: number): void {
    if (scale === 0) {
      // Only the first frame of a freeze counts.
      if (this.timeScale !== 0) this.out.cue('hitStop');
      this.timeScale = 0;
      return;
    }
    const slow = scale < 0.98;
    if (slow && !this.slow) {
      this.out.cue('slowIn');
      this.out.dip(0.3, 0.5);
    } else if (!slow && this.slow) {
      this.out.cue('slowOut');
    }
    this.slow = slow;
    this.timeScale = scale;
  }

  nearMiss(): void {
    this.out.cue('nearMiss');
    this.out.dip(0.35, 0.3);
  }

  startCinematic(kind: CinematicKind, seconds: number): void {
    if (this.cinematic === kind) return;
    this.cinematic = kind;
    this.cinematicAge = 0;
    this.cinematicSeconds = Math.max(0.5, Number.isFinite(seconds) ? seconds : 2);
    this.roared = false;
    if (kind === 'bossIntro') {
      // The call may arrive just before the cinematic is announced.
      this.bossVoice = this.lastVoiceAge < 1.5 ? this.lastVoice : null;
      // A roar already under way would spoil the silence: it returns at the right moment.
      this.out.stop(...VOICES);
      this.out.cue('bossDrone');
    } else if (kind === 'bossDown') {
      this.out.stop(...VOICES);
      this.out.cue('bossFinal');
      this.out.cue('bossTail');
      this.sinceDanger = 0;
    } else if (kind === 'summit') {
      this.out.cue('summitScore');
      this.out.cue('flagFlap');
    } else {
      this.out.cue('cineSweep');
    }
  }

  /**
   * A creature has just called out during the boss's entrance: keep the call for the
   * reveal. Returns true if the caller should not play it now.
   */
  holdBossVoice(_kind: CreatureKind, cue: Cue): boolean {
    this.lastVoice = cue;
    this.lastVoiceAge = 0;
    if (this.cinematic !== 'bossIntro' || this.roared) return false;
    this.bossVoice = cue;
    return true;
  }

  startSetPiece(kind: SetPieceKind): void {
    if (this.setPiece?.kind === kind) return;
    if (this.setPiece) this.ended = { kind: this.setPiece.kind, fade: 1 };
    this.setPiece = { kind, age: 0 };
    this.stunned = 0;
    this.out.stop(...(COVERED_BY[kind] ?? []));
    this.out.cue(SET_PIECES[kind].stinger);
    this.out.dip(0.45, 1.2);
  }

  endSetPiece(kind: SetPieceKind, survived: boolean): void {
    if (this.setPiece?.kind !== kind) return;
    this.setPiece = null;
    this.ended = { kind, fade: survived ? 2.8 : 0.35 };
    this.sinceDanger = 0;
    if (survived) {
      this.out.cue('release');
    } else {
      this.out.cue('caughtImpact');
      this.out.dip(0.6, 1.5);
      this.stunned = 1;
    }
  }

  /** Whether a hazard's own sound would double what the set piece is already saying. */
  covers(id: AnySfxId): boolean {
    return this.setPiece !== null && (COVERED_BY[this.setPiece.kind]?.includes(id) ?? false);
  }

  /** Something threatening has just stopped (the music has left danger). */
  relieved(): void {
    this.sinceDanger = 0;
  }

  /** Advances by real seconds; not called while paused. */
  update(dt: number): void {
    this.sinceDanger += dt;
    this.lastVoiceAge += dt;
    this.stunned = Math.max(0, this.stunned - dt / 3.5);
    if (this.setPiece) {
      this.setPiece.age += dt;
      if (this.setPiece.age > SET_PIECE_TIMEOUT) {
        this.ended = { kind: this.setPiece.kind, fade: 3 };
        this.setPiece = null;
      }
    }
    let hush = 0;
    if (this.cinematic) {
      this.cinematicAge += dt;
      if (this.cinematic === 'bossIntro') {
        if (!this.roared && this.cinematicAge >= BOSS_ROAR_AT) {
          this.roared = true;
          const voice = this.bossVoice;
          if (voice) {
            this.out.cue(voice.id, 1.3, voice.pitch * 0.92);
          } else {
            this.out.cue('bossRoar');
          }
          this.out.dip(0.4, 1.8);
        }
        hush = this.roared ? 0 : 1;
      } else if (this.cinematic === 'bossDown') {
        hush = this.cinematicAge < 2 ? 0.6 : 0;
      }
      if (this.cinematicAge >= Math.max(this.cinematicSeconds, this.cinematic === 'bossIntro' ? BOSS_ROAR_AT + 0.1 : 0)) this.cinematic = null;
    }
    this.hush = hush;
  }

  /** Leaving the run: everything ends without a flourish. */
  reset(): void {
    if (this.setPiece) this.ended = { kind: this.setPiece.kind, fade: 0.6 };
    this.setPiece = null;
    this.cinematic = null;
    this.lastVoice = null;
    this.hush = 0;
    this.stunned = 0;
    this.slow = false;
    this.timeScale = 1;
    this.sinceDanger = 999;
  }
}
