/**
 * Flow, multiplier and points of the run in progress. `onEvent` and `update`
 * run in the middle of play, so they only write to fields and pooled objects.
 */
import type { BiomeId, CreatureKind, DamageSource, HazardKind, RouteId } from '../core/types';
import type { MetaEventName, MetaEvents } from './events';
import { KILL_FACT, clearFacts, emptyRunFacts, type RunFacts } from './facts';
import {
  ACTIONS, ACTION_IDS, AMBIENT, FINISH, FLOW, FLOW_STEPS, KILL_ACTION, PACE, SCORE_GROUPS,
  type ActionId, type ScoreGroup,
} from './tables';

/** What a pop on the HUD says: points for an action, or a change of the multiplier. */
export type PopKind = ActionId | 'stepUp' | 'stepDown' | 'saved' | 'tokenReady';

export interface Pop {
  /** Counts up through the run; 0 means the slot was never used. */
  seq: number;
  kind: PopKind;
  key: string;
  points: number;
  /** The multiplier in force after this pop. */
  multiplier: number;
  /** Run time in seconds when it happened. */
  at: number;
}

export const POP_SLOTS = 12;
const HAZARD_SLOTS = 8;

/** What the HUD reads every frame. The same object for the life of the game. */
export interface HudState {
  readonly active: boolean;
  /** 0..FLOW.max */
  readonly flow: number;
  /** Fill of the meter inside the current step, 0..1. */
  readonly stepFill: number;
  /** 1..5 */
  readonly multiplier: number;
  readonly stepKey: string;
  readonly score: number;
  /** Links in the current chain of stones. */
  readonly chain: number;
  /** Seconds left before the chain breaks. */
  readonly chainLeft: number;
  /** 1 when a close-call token is banked. */
  readonly token: number;
  /** Charge towards the next token, 0..1. */
  readonly tokenFill: number;
  /** A ring: the newest is `pops[(popCount - 1) % pops.length]`. */
  readonly pops: readonly Readonly<Pop>[];
  readonly popCount: number;
}

function isCreature(source: DamageSource): boolean {
  return source in KILL_FACT;
}

export interface ScorerPerks {
  /** Extra seconds before flow falls. */
  flowGrace: number;
  startFlow: number;
  startToken: number;
  chainSeconds: number;
}

export class RunScorer implements HudState {
  active = false;
  flow = 0;
  /** Index into FLOW_STEPS. */
  step = 0;
  score = 0;
  chain = 0;
  chainLeft = 0;
  token = 0;
  charge = 0;
  popCount = 0;
  readonly pops: Pop[] = Array.from({ length: POP_SLOTS }, () => ({ seq: 0, kind: 'stone', key: '', points: 0, multiplier: 1, at: 0 }));

  readonly facts: RunFacts = emptyRunFacts();
  readonly groups = {} as Record<ScoreGroup, number>;
  /** Points that exist only because of the multiplier. */
  flowBonus = 0;
  routeId: RouteId = 'route1';
  daily = false;
  seed = 0;
  /** Play seconds since the start. */
  time = 0;
  /** Sum of the par times of the stages finished. */
  par = 0;
  hits = 0;
  players = 1;
  revived = false;
  summit = false;
  cairnPassed = false;
  relicsPlaced = -1;
  setPiecesFailed = 0;

  private down = false;
  private idle = 0;
  private sinceStep = 0;
  private sinceHit = 0;
  private stageTime = 0;
  private stageHits = 0;
  private stageDone = false;
  private biome: BiomeId = 'valley';
  private bossFight = false;
  private bossHurt = false;
  private inSetPiece = false;
  private explicitHazards = false;
  private readonly used = {} as Record<ActionId, number>;
  private readonly pending: { kind: HazardKind | null; left: number }[] =
    Array.from({ length: HAZARD_SLOTS }, () => ({ kind: null, left: 0 }));
  private perks: ScorerPerks = { flowGrace: 0, startFlow: 0, startToken: 0, chainSeconds: 0 };

  constructor() {
    for (const id of ACTION_IDS) this.used[id] = 0;
    for (const g of SCORE_GROUPS) this.groups[g] = 0;
  }

  get multiplier(): number {
    return FLOW_STEPS[this.step].multiplier;
  }
  get stepKey(): string {
    return FLOW_STEPS[this.step].nameKey;
  }
  get stepFill(): number {
    const from = FLOW_STEPS[this.step].from;
    const to = this.step + 1 < FLOW_STEPS.length ? FLOW_STEPS[this.step + 1].from : FLOW.max;
    return Math.min(1, Math.max(0, (this.flow - from) / (to - from)));
  }
  get tokenFill(): number {
    return this.token >= FLOW.tokenMax ? 1 : this.charge / FLOW.tokenCharge;
  }

  begin(routeId: RouteId, daily: boolean, seed: number, perks: ScorerPerks): void {
    this.perks = perks;
    this.routeId = routeId;
    this.daily = daily;
    this.seed = seed;
    this.active = true;
    this.flow = Math.min(FLOW.max, perks.startFlow);
    this.step = 0;
    this.settleStep(false);
    this.score = this.flowBonus = this.time = this.par = this.hits = 0;
    this.chain = this.chainLeft = this.charge = 0;
    this.token = Math.min(FLOW.tokenMax, perks.startToken);
    this.popCount = 0;
    for (const pop of this.pops) pop.seq = 0;
    clearFacts(this.facts);
    this.facts.bestMultiplier = this.multiplier;
    for (const g of SCORE_GROUPS) this.groups[g] = 0;
    this.players = 1;
    this.relicsPlaced = -1;
    this.setPiecesFailed = 0;
    this.revived = this.summit = this.cairnPassed = this.down = false;
    this.bossFight = this.bossHurt = this.inSetPiece = this.explicitHazards = false;
    this.idle = this.sinceStep = 0;
    this.sinceHit = FLOW.hitGrace;
    this.clearPending();
    this.beginStage('valley');
  }

  end(): void {
    this.active = false;
  }

  /** `dt` is play time: 0 or no call while paused, slowed in slow motion. */
  update(dt: number): void {
    if (!this.active || this.down || this.summit || !(dt > 0)) return;
    this.time += dt;
    this.stageTime += dt;
    this.idle += dt;
    this.sinceStep += dt;
    this.sinceHit += dt;
    if (this.step === FLOW_STEPS.length - 1) this.facts.feverSeconds += dt;
    if (this.chain > 0) {
      this.chainLeft -= dt;
      if (this.chainLeft <= 0) this.breakChain();
    }
    if (this.idle > FLOW.grace + this.perks.flowGrace && this.flow > 0) {
      const slow = this.sinceStep <= FLOW.strideSeconds ? FLOW.strideDecay : 1;
      this.flow = Math.max(0, this.flow - FLOW_STEPS[this.step].decay * slow * dt);
      this.settleStep(true);
    }
    for (let i = 0; i < HAZARD_SLOTS; i++) {
      const p = this.pending[i];
      if (p.kind === null) continue;
      p.left -= dt;
      if (p.left > 0) continue;
      p.kind = null;
      this.clearedHazard();
    }
  }

  onEvent<K extends MetaEventName>(name: K, payload: MetaEvents[K]): void {
    if (!this.active) return;
    const { facts } = this;
    switch (name as MetaEventName) {
      case 'run:stageEntered':
        this.biome = (payload as MetaEvents['run:stageEntered']).biome;
        break;
      case 'checkpoint:reached':
        this.finishStage(false);
        this.beginStage(this.biome);
        break;
      case 'run:summit':
        if (this.summit) break;
        this.finishStage(true);
        this.summit = true;
        break;
      case 'run:revived':
        this.down = false;
        this.revived = true;
        this.idle = 0;
        break;
      case 'player:died':
        this.down = true;
        this.inSetPiece = this.bossFight = false;
        this.flow = 0;
        this.settleStep(true);
        this.breakChain();
        this.clearPending();
        break;
      case 'player:damaged': {
        const hit = payload as MetaEvents['player:damaged'];
        if (hit.amount > 0 && !AMBIENT.includes(hit.source)) this.onHit(hit.source);
        break;
      }
      case 'player:step':
        this.sinceStep = 0;
        break;
      case 'creature:died': {
        const { kind } = payload as MetaEvents['creature:died'];
        if (!(kind in KILL_FACT)) break;
        facts.kills++;
        facts[KILL_FACT[kind as CreatureKind]]++;
        this.award(KILL_ACTION[kind as CreatureKind]);
        break;
      }
      case 'hazard:triggered':
        this.watchHazard((payload as MetaEvents['hazard:triggered']).kind);
        break;
      case 'hazard:cleared':
        if (!this.explicitHazards) this.clearPending();
        this.explicitHazards = true;
        if ((payload as MetaEvents['hazard:cleared']).untouched) this.clearedHazard();
        break;
      case 'item:collected': {
        const item = payload as MetaEvents['item:collected'];
        if (item.kind === 'stone') this.onStone(Math.max(0, item.amount) || 0);
        else if (item.kind === 'relic') {
          facts.relics++;
          this.award('relic');
        } else if (item.kind === 'journalPage') {
          facts.pages++;
          this.award('page');
        }
        break;
      }
      case 'item:used': {
        const tool = (payload as MetaEvents['item:used']).kind;
        if (tool === 'tea') facts.teaUsed++;
        else if (tool === 'flare') facts.flaresUsed++;
        break;
      }
      case 'thrill:nearMiss': {
        const dodge = isCreature((payload as MetaEvents['thrill:nearMiss']).source);
        if (dodge) facts.perfectDodges++;
        else facts.nearMisses++;
        this.award(dodge ? 'perfectDodge' : 'nearMiss');
        this.chargeToken(dodge ? 2 : 1);
        break;
      }
      case 'thrill:cinematic': {
        const { kind } = payload as MetaEvents['thrill:cinematic'];
        if (kind === 'bossIntro') {
          this.bossFight = true;
          this.bossHurt = false;
        } else if (kind === 'bossDown') {
          facts.bosses++;
          if (this.bossFight && !this.bossHurt) facts.flawlessBosses++;
          this.bossFight = false;
          this.award('boss');
        }
        break;
      }
      case 'setPiece:started':
        this.inSetPiece = true;
        break;
      case 'setPiece:ended':
        this.inSetPiece = false;
        if ((payload as MetaEvents['setPiece:ended']).survived) {
          facts.setPieces++;
          this.award('setPiece');
        } else this.setPiecesFailed++;
        break;
      case 'run:layout':
        this.relicsPlaced = (payload as MetaEvents['run:layout']).relics;
        break;
      case 'cairn:passed':
        if (this.cairnPassed) break;
        this.cairnPassed = true;
        facts.cairns++;
        this.award('cairn');
        break;
      case 'coop:party': {
        const n = (payload as MetaEvents['coop:party']).players;
        // The most there were at any time: a friend dropping out takes nothing away.
        if (n > this.players) this.players = Math.min(FINISH.maxTeammates + 1, Math.floor(n));
        break;
      }
      case 'coop:revivedTeammate':
        facts.coopRevives++;
        this.award('teamRevive');
        break;
      default:
        break;
    }
  }

  // ---------------------------------------------------------------- rules

  private beginStage(biome: BiomeId): void {
    this.biome = biome;
    this.stageTime = 0;
    this.stageHits = 0;
    this.stageDone = false;
    for (let i = 0; i < ACTION_IDS.length; i++) this.used[ACTION_IDS[i]] = 0;
  }

  private finishStage(last: boolean): void {
    if (this.stageDone) return;
    this.stageDone = true;
    const par = PACE.par[this.biome] + (last ? PACE.boss : 0);
    this.par += par;
    this.facts.stages++;
    this.award('stage');
    if (this.stageHits === 0) {
      this.facts.cleanStages++;
      this.award('cleanStage');
    }
    const saved = par - this.stageTime;
    if (saved > 0) {
      this.facts.fastStages++;
      this.award('fastStage', Math.min(1, saved / PACE.fullAt));
    }
  }

  /** Pays an action: `share` scales its points (time bonus), `extra` is added before the multiplier. */
  private award(id: ActionId, share = 1, extra = 0): void {
    const def = ACTIONS[id];
    const repeat = this.used[id]++ < def.full ? 1 : FLOW.repeatShare;
    // Flow first: the action that lifts the multiplier is already paid at the new one.
    this.flow = Math.min(FLOW.max, this.flow + def.flow * repeat);
    this.settleStep(true);
    this.idle = 0;
    if (this.chain > 0) this.chainLeft = FLOW.chainWindow + this.perks.chainSeconds;
    const base = Math.round((def.points * share + extra) * repeat);
    const points = base * this.multiplier;
    this.score += points;
    this.flowBonus += points - base;
    this.groups[def.group] += points;
    this.pop(id, def.key, points);
  }

  private onStone(amount: number): void {
    this.facts.stones += amount;
    this.chain++;
    this.chainLeft = FLOW.chainWindow + this.perks.chainSeconds;
    if (this.chain > this.facts.bestChain) this.facts.bestChain = this.chain;
    this.award('stone', 1, Math.min(FLOW.chainCap, this.chain - 1) * FLOW.chainStep);
  }

  private breakChain(): void {
    this.chain = 0;
    this.chainLeft = 0;
  }

  private onHit(source: DamageSource): void {
    this.hits++;
    this.stageHits++;
    if (this.bossFight) this.bossHurt = true;
    for (let i = 0; i < HAZARD_SLOTS; i++) if (this.pending[i].kind === source) this.pending[i].kind = null;
    if (this.sinceHit < FLOW.hitGrace) return;
    this.sinceHit = 0;
    if (this.token > 0) {
      this.token--;
      this.facts.tokensUsed++;
      this.pop('saved', 'meta.pop.saved', 0);
      return;
    }
    this.breakChain();
    if (this.step === 0) {
      this.flow *= FLOW.hitKeep;
      return;
    }
    const below = FLOW_STEPS[this.step - 1].from;
    this.flow = below + (FLOW_STEPS[this.step].from - below) * FLOW.hitKeep;
    this.settleStep(true);
  }

  private chargeToken(amount: number): void {
    if (this.token >= FLOW.tokenMax) return;
    this.charge += amount;
    if (this.charge < FLOW.tokenCharge) return;
    this.charge = 0;
    this.token++;
    this.pop('tokenReady', 'meta.pop.tokenReady', 0);
  }

  private watchHazard(kind: HazardKind): void {
    if (this.explicitHazards || this.inSetPiece) return;
    let free = -1;
    for (let i = 0; i < HAZARD_SLOTS; i++) {
      // The same obstacle warning again (a row of traps): one obstacle, not many.
      if (this.pending[i].kind === kind) {
        this.pending[i].left = FLOW.hazardSettle;
        return;
      }
      if (this.pending[i].kind === null) free = i;
    }
    if (free < 0) return;
    this.pending[free].kind = kind;
    this.pending[free].left = FLOW.hazardSettle;
  }

  private clearPending(): void {
    for (let i = 0; i < HAZARD_SLOTS; i++) this.pending[i].kind = null;
  }

  private clearedHazard(): void {
    // Some traps arm themselves again: waiting beside one must not finish a mission.
    if (this.used.hazard < ACTIONS.hazard.full) this.facts.hazardsCleared++;
    this.award('hazard');
  }

  /** Brings the step in line with the flow, and says so when it moved. */
  private settleStep(announce: boolean): void {
    let step = 0;
    while (step + 1 < FLOW_STEPS.length && this.flow >= FLOW_STEPS[step + 1].from) step++;
    if (step === this.step) return;
    const up = step > this.step;
    this.step = step;
    if (this.multiplier > this.facts.bestMultiplier) this.facts.bestMultiplier = this.multiplier;
    if (announce) this.pop(up ? 'stepUp' : 'stepDown', FLOW_STEPS[step].nameKey, 0);
  }

  private pop(kind: PopKind, key: string, points: number): void {
    const slot = this.pops[this.popCount % POP_SLOTS];
    slot.seq = ++this.popCount;
    slot.kind = kind;
    slot.key = key;
    slot.points = points;
    slot.multiplier = this.multiplier;
    slot.at = this.time;
  }
}
