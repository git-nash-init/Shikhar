/** The old rope bridge starts to go as soon as the hero is a third of the way over. */
import { RopeBridge } from '../hazards/ground';
import { SetPiece } from './piece';

export class BridgeCollapse extends SetPiece {
  override readonly sources = ['ropeBridge'] as const;
  private bridge: RopeBridge | null = null;

  /** The bridge itself says when the hero is far enough across. */
  ready(): boolean {
    if (!this.bridge) {
      for (const h of this.world.hazards?.list ?? []) {
        if (h instanceof RopeBridge && Math.abs(h.position.z - (this.plan.z + this.plan.end) / 2) < 6) this.bridge = h;
      }
    }
    return this.bridge?.thirdAcross() ?? false;
  }

  start(): void {
    this.bridge?.collapse();
    this.ctx.render.addCameraShake(0.5);
  }

  step(dt: number): boolean {
    this.time += dt;
    this.danger = 0.85;
    this.ctx.render.addCameraShake(0.04);
    const { bridge } = this;
    return !bridge || (this.time > 0.5 && !bridge.heroOn()) || this.time > 12;
  }
}
