/**
 * PLACEHOLDER interface: bare buttons and a text HUD so the whole loop can be
 * played. The UI owner replaces the internals (menus, camp, HUD, touch
 * controls, results, settings, tutorial) while keeping `createUi` and the
 * UiApi contract.
 */
import type { GameContext, UiApi } from '../core/types';

export function createUi(ctx: GameContext, root: HTMLElement): UiApi {
  const panel = document.createElement('div');
  panel.style.cssText =
    'position:absolute;inset:0;display:flex;flex-direction:column;gap:12px;align-items:center;justify-content:center;pointer-events:none;color:#fff;text-shadow:0 1px 3px #000;font-size:18px';
  const hud = document.createElement('div');
  hud.style.cssText = 'position:absolute;left:12px;top:12px;color:#fff;text-shadow:0 1px 3px #000;font-size:14px;white-space:pre';
  root.append(panel, hud);

  const button = (label: string, onTap: () => void) => {
    const element = document.createElement('button');
    element.textContent = label;
    element.dataset.action = label;
    element.style.cssText = 'pointer-events:auto;min-width:200px;min-height:48px;font-size:18px;border-radius:10px;border:0;background:#d9482b;color:#fff';
    element.addEventListener('click', () => {
      ctx.audio.unlock();
      onTap();
    });
    return element;
  };

  const show = () => {
    panel.replaceChildren();
    const flow = ctx.flow;
    if (flow.state === 'menu') {
      panel.append('SHIKHAR', button('Play', () => void flow.toCamp()));
    } else if (flow.state === 'camp') {
      panel.append(`Stones: ${ctx.save.data.stones}`, button('Start expedition', () => void flow.startRun('route1')));
    } else if (flow.state === 'paused') {
      panel.append('Paused', button('Resume', () => flow.resume()), button('Abandon', () => void flow.abandonRun()));
    } else if (flow.state === 'runOver') {
      if (flow.runOverPhase === 'reviveOffer') {
        panel.append('You are down', button('Revive', () => void flow.acceptRevive()), button('No thanks', () => void flow.declineRevive()));
      } else if (flow.runOverPhase === 'results' && flow.lastResult) {
        const result = flow.lastResult;
        panel.append(
          `${result.outcome === 'summit' ? 'Summit reached' : 'Run over'} — score ${result.score}, stones +${result.stones}`,
          button('Retry', () => void flow.retry()),
          button('Camp', () => void flow.toCamp()),
        );
      }
    } else if (flow.state === 'boot') {
      panel.append('Loading…');
    }
  };

  const api: UiApi = {
    modalOpen: false,
    toast() {},
    init() {
      ctx.events.on('state:changed', show);
      ctx.events.on('runOver:phase', show);
      show();
    },
    update() {
      const run = ctx.gameplay.run;
      if (ctx.flow.state !== 'run' || !run) {
        hud.textContent = '';
        return;
      }
      const v = ctx.vitals;
      hud.textContent = `Health ${Math.ceil(v.health)}/${v.maxHealth}\nWarmth ${Math.ceil(v.warmth)}\nStamina ${Math.ceil(v.stamina)}\nStage ${run.stageIndex + 1}/${run.plan.stages.length}  ${Math.floor(run.distance)} m`;
    },
  };
  return api;
}
