/** Settings, remove-ads and the small information panels. */
import { enterFullscreen, exitFullscreen, isFullscreen } from '../core/fullscreen';
import { detectTier } from '../core/quality';
import type { PurchaseOutcome } from '../core/types';
import type { Settings } from '../core/save';
import { vista } from './art';
import { h, iconEl } from './dom';
import type { IconName } from './icons';
import { dialog, type Kit, type Modals } from './kit';
import { snapTo } from './logic';
import { fullscreenOffered, watchFullscreen } from './screenmode';

export class SettingsUi {
  /** Message key shown under the store buttons. */
  private storeMessage = '';
  private storeBusy = false;
  /** The line under "Quality": it names the tier in use, which can change by itself. */
  private qualityHint = h('small');
  /** Slider changes waiting for the next frame. */
  private pending: ((s: Settings) => void) | null = null;

  constructor(
    private kit: Kit,
    private modals: Modals,
    private toast: (key: string) => void,
  ) {}

  /** The renderer moved to another tier, by hand or by itself. */
  tierChanged(): void {
    const { kit } = this;
    const { quality } = kit.ctx.save.data.settings;
    const tier = kit.t(`ui.set.${quality === 'auto' ? kit.ctx.render.tier : quality}`);
    this.qualityHint.textContent = kit.t(quality === 'auto' ? 'ui.set.autoHint' : 'ui.set.fixedHint', { tier });
  }

  openSettings(): void {
    this.storeMessage = '';
    this.modals.push(() => this.buildSettings());
  }

  openRemoveAds(): void {
    this.storeMessage = '';
    this.modals.push(() => {
      const kit = this.kit;
      const gain = (icon: IconName, key: string) => h('li', '', iconEl(icon), h('span', '', kit.t(key)));
      return dialog(
        kit,
        kit.t('ui.ads.remove'),
        'sk-ads',
        () => this.modals.pop(),
        h('div', 'sk-ads-art', vista('route3'), h('b', '', kit.t('ui.ads.sheet'))),
        h('div', 'sk-scroll sk-ads-body', h('ul', 'sk-gains', gain('noads', 'ui.ads.b1'), gain('heart', 'ui.ads.b2'), gain('once', 'ui.ads.b3')), this.storeBlock()),
      );
    });
  }

  private openText(titleKey: string, sections: [string | null, string][]): void {
    const { kit } = this;
    this.modals.push(() =>
      dialog(
        kit,
        kit.t(titleKey),
        'sk-text',
        () => this.modals.pop(),
        h('div', 'sk-scroll', ...sections.flatMap(([head, body]) => [head ? h('h3', '', kit.t(head)) : null, h('p', '', kit.t(body))])),
      ),
    );
  }

  /** Purchase and restore, or the thank-you state. */
  private storeBlock(): HTMLElement {
    const kit = this.kit;
    const money = kit.ctx.monetization;
    const block = h('div', 'sk-store');
    if (money.adsRemoved) {
      block.append(h('div', 'sk-thanks', iconEl('check'), h('span', '', kit.t('ui.ads.thanks'))));
      return block;
    }
    if (!money.available) {
      block.append(
        kit.button({ action: 'remove-ads-buy', label: kit.t('ui.ads.remove'), disabled: true, className: 'sk-primary sk-hero', onTap: () => {} }),
        kit.button({ action: 'restore-purchase', label: kit.t('ui.ads.restore'), disabled: true, className: 'sk-quiet', onTap: () => {} }),
        h('p', 'sk-note', kit.t('ui.ads.androidOnly')),
      );
      return block;
    }
    block.append(
      kit.button({
        action: 'remove-ads-buy',
        label: kit.t('ui.ads.buy', { price: money.getRemoveAdsPrice() }),
        className: 'sk-primary sk-hero',
        disabled: this.storeBusy,
        onTap: () => void this.purchase(),
      }),
      kit.button({
        action: 'restore-purchase',
        label: kit.t('ui.ads.restore'),
        className: 'sk-quiet',
        disabled: this.storeBusy,
        onTap: () => void this.restore(),
      }),
    );
    if (this.storeMessage) {
      const message = h('p', 'sk-note', kit.t(this.storeMessage));
      message.setAttribute('role', 'status');
      block.append(message);
    }
    return block;
  }

  private async purchase(): Promise<void> {
    if (this.storeBusy) return;
    this.storeBusy = true;
    this.storeMessage = 'ui.ads.working';
    this.modals.refresh();
    let outcome: PurchaseOutcome = 'error';
    try {
      outcome = await this.kit.ctx.monetization.purchaseRemoveAds();
    } catch (error) {
      console.warn('[ui] purchase failed', error);
    }
    this.storeBusy = false;
    this.storeMessage = `ui.ads.${outcome}`;
    this.kit.play(outcome === 'purchased' ? 'uiBuy' : outcome === 'cancelled' || outcome === 'pending' ? 'uiBack' : 'uiError');
    if (!this.modals.open) this.toast(this.storeMessage);
    this.modals.refresh();
  }

  private async restore(): Promise<void> {
    if (this.storeBusy) return;
    this.storeBusy = true;
    this.storeMessage = 'ui.ads.working';
    this.modals.refresh();
    let restored = false;
    let failed = false;
    try {
      restored = await this.kit.ctx.monetization.restorePurchases();
    } catch (error) {
      console.warn('[ui] restore failed', error);
      failed = true;
    }
    this.storeBusy = false;
    this.storeMessage = failed ? 'ui.ads.unavailable' : restored ? 'ui.ads.restored' : 'ui.ads.nothing';
    this.kit.play(restored ? 'uiBuy' : 'uiError');
    if (!this.modals.open) this.toast(this.storeMessage);
    this.modals.refresh();
  }

  private apply(change: (settings: Settings) => void): void {
    const { ctx } = this.kit;
    change(ctx.save.data.settings);
    ctx.save.commit();
    ctx.events.emit('settings:changed', {});
  }

  private segmented<T extends string | number | boolean>(
    action: string,
    label: string,
    options: [T, string][],
    current: T,
    pick: (value: T) => void,
    hint?: string | HTMLElement,
  ): HTMLElement {
    const isSwitch = options.length === 2 && typeof options[0][0] === 'boolean' && action !== 'sprintmode';
    const group = h('div', `sk-seg${isSwitch ? ' sk-switch' : ''}${isSwitch && current === true ? ' is-true' : ''}`);
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    const buttons: [T, HTMLElement][] = [];
    for (const [value, text] of options) {
      const button = this.kit.button({
        action: `${action}-${value}`,
        label: text,
        onTap: () => {
          pick(value);
          // Only this row changed, so only this row is touched.
          for (const [v, b] of buttons) b.setAttribute('aria-pressed', String(v === value));
          if (isSwitch) group.classList.toggle('is-true', value === true);
        },
      });
      button.setAttribute('aria-pressed', String(value === current));
      buttons.push([value, button]);
      group.append(button);
    }
    return h('div', 'sk-row', h('span', 'sk-row-label', label), group, typeof hint === 'string' ? h('small', '', hint) : hint);
  }

  /** A slider that leans towards round values and applies at most once a frame. */
  private slider(action: string, label: string, min: number, max: number, value: number, write: (s: Settings, v: number) => void, marks = [0, 0.25, 0.5, 0.75, 1]): HTMLElement {
    const input = h('input', 'sk-range');
    const paint = (v: number) => input.style.setProperty('--v', String((v - min) / (max - min)));
    paint(value);
    let current = value;
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = '0.01';
    input.value = String(value);
    input.dataset.action = action;
    input.setAttribute('aria-label', label);
    const shown = h('output', 'sk-range-value', `${Math.round(value * 100)}%`);
    input.addEventListener('input', () => {
      const next = snapTo(Math.round(Number(input.value) * 20) / 20, marks, (max - min) * 0.03);
      if (Math.abs(next - Number(input.value)) > 1e-6) input.value = String(next);
      if (next === current) return;
      current = next;
      paint(next);
      shown.textContent = `${Math.round(next * 100)}%`;
      this.kit.tick(marks.includes(next) ? 0.9 : 0.4);
      if (this.pending === null) {
        requestAnimationFrame(() => {
          const change = this.pending;
          this.pending = null;
          if (change) this.apply(change);
        });
      }
      this.pending = (s) => write(s, current);
    });
    const track = h('div', 'sk-range-wrap', input);
    for (const mark of marks) {
      if (mark <= min || mark >= max) continue;
      const tick = h('i');
      tick.style.setProperty('--at', String((mark - min) / (max - min)));
      track.prepend(tick);
    }
    return h('div', 'sk-row', h('span', 'sk-row-label', label), h('div', 'sk-slider', track, shown));
  }

  private buildSettings(): HTMLElement {
    const kit = this.kit;
    const ctx = kit.ctx;
    const s = ctx.save.data.settings;
    const t = (key: string) => kit.t(key);
    const onOff: [boolean, string][] = [
      [false, t('ui.set.off')],
      [true, t('ui.set.on')],
    ];
    const group = (icon: IconName, title: string, ...rows: (HTMLElement | null)[]) => h('section', 'sk-group', h('h3', '', iconEl(icon), title), ...rows);

    this.qualityHint = h('small');
    this.tierChanged();
    let fullscreen: HTMLElement | null = null;
    if (fullscreenOffered()) {
      const row = this.segmented('fullscreen', t('ui.fullscreen'), onOff, isFullscreen(), (on) => void Promise.resolve(on ? enterFullscreen() : exitFullscreen()).then(show));
      // The browser has the last word: it may refuse, and the player may leave with a gesture.
      const show = () => row.querySelectorAll('button').forEach((button, i) => button.setAttribute('aria-pressed', String((i === 1) === isFullscreen())));
      watchFullscreen(row, show);
      fullscreen = row;
    }

    const groups = h(
      'div',
      'sk-groups',
      group(
        'globe',
        t('ui.set.language'),
        this.segmented(
          'lang',
          t('ui.set.language'),
          [
            ['en', 'English'],
            ['hi', 'हिन्दी'],
          ],
          s.language,
          (v) => this.apply((st) => (st.language = v as Settings['language'])),
        ),
      ),
      group(
        'chip',
        t('ui.set.display'),
        this.segmented(
          'quality',
          t('ui.set.quality'),
          [
            ['auto', t('ui.set.auto')],
            ['low', t('ui.set.low')],
            ['medium', t('ui.set.medium')],
            ['high', t('ui.set.high')],
          ],
          s.quality,
          (v) => {
            this.apply((st) => (st.quality = v as Settings['quality']));
            // The shell only applies explicit tiers, so "auto" is applied here.
            if (v === 'auto' && !ctx.debug.quality) ctx.render.setQuality(detectTier());
            this.tierChanged();
          },
          this.qualityHint,
        ),
        this.segmented(
          'fps',
          t('ui.set.fps'),
          [
            [30, '30'],
            [60, '60'],
          ],
          s.fpsCap >= 60 ? 60 : 30,
          (v) => this.apply((st) => (st.fpsCap = v)),
        ),
        this.segmented(
          'glassblur',
          t('ui.set.blur'),
          [
            ['auto', t('ui.set.auto')],
            ['on', t('ui.set.on')],
            ['off', t('ui.set.off')],
          ],
          s.glassBlur,
          (v) => this.apply((st) => (st.glassBlur = v as Settings['glassBlur'])),
          t('ui.set.blurHint'),
        ),
        this.segmented('showperf', t('ui.set.perf'), onOff, s.showPerf, (v) => this.apply((st) => (st.showPerf = v))),
        fullscreen,
      ),
      group(
        'sound',
        t('ui.set.sound'),
        this.slider('volume-master', t('ui.set.master'), 0, 1, s.masterVolume, (st, v) => (st.masterVolume = v)),
        this.slider('volume-music', t('ui.set.music'), 0, 1, s.musicVolume, (st, v) => (st.musicVolume = v)),
        this.slider('volume-sfx', t('ui.set.sfx'), 0, 1, s.sfxVolume, (st, v) => (st.sfxVolume = v)),
      ),
      group(
        'comfort',
        t('ui.set.comfort'),
        this.segmented('reducemotion', t('ui.set.reduceMotion'), onOff, s.reduceMotion, (v) => this.apply((st) => (st.reduceMotion = v)), t('ui.set.reduceMotionHint')),
        this.segmented('haptics', t('ui.set.haptics'), onOff, s.haptics, (v) => this.apply((st) => (st.haptics = v))),
      ),
      group(
        'pad',
        t('ui.set.controls'),
        this.slider('sensitivity', t('ui.set.sensitivity'), 0.4, 2, s.sensitivity, (st, v) => (st.sensitivity = v), [0.5, 1, 1.5, 2]),
        this.segmented('invert', t('ui.set.invert'), onOff, s.invertY, (v) => this.apply((st) => (st.invertY = v))),
        this.segmented('lefthand', t('ui.set.lefthand'), onOff, s.leftHanded, (v) => this.apply((st) => (st.leftHanded = v))),
        this.segmented(
          'sprintmode',
          t('ui.set.sprint'),
          [
            [false, t('ui.set.hold')],
            [true, t('ui.set.toggle')],
          ],
          kit.prefs().sprintToggle,
          (v) => {
            kit.prefs().sprintToggle = v;
            this.apply(() => {});
          },
        ),
      ),
    );
    const body = h('div', 'sk-scroll sk-settings-body', groups);

    const links = h('div', 'sk-links');
    links.append(
      kit.button({
        action: 'privacy-options',
        label: t('ui.set.privacyOptions'),
        disabled: !ctx.monetization.available,
        onTap: () => void ctx.monetization.openPrivacyOptions().catch(() => this.toast('ui.ads.unavailable')),
      }),
      kit.button({ action: 'privacy-policy', label: t('ui.set.privacy'), onTap: () => this.openText('ui.set.privacy', [[null, 'ui.privacy.body']]) }),
      kit.button({ action: 'credits', label: t('ui.set.credits'), onTap: () =>
          this.openText('ui.set.credits', [
            [null, 'ui.credits.body'],
            ['ui.credits.art', 'ui.credits.artBody'],
            ['ui.credits.fonts', 'ui.credits.fontsBody'],
            ['ui.credits.code', 'ui.credits.codeBody'],
          ]) }),
    );
    // Never offer a wipe while an expedition is in progress.
    if (ctx.flow.state === 'menu' || ctx.flow.state === 'camp') {
      links.append(kit.button({ action: 'reset-progress', label: t('ui.set.reset'), className: 'sk-danger', onTap: () => this.confirmReset(1) }));
    }
    body.append(group('shield', t('ui.set.purchases'), this.storeBlock(), links));

    return dialog(kit, t('ui.settings'), 'sk-settings', () => this.modals.pop(), body);
  }

  /** Two separate confirmations before anything is erased. */
  private confirmReset(step: 1 | 2): void {
    const kit = this.kit;
    this.modals.push(() =>
      dialog(
        kit,
        kit.t('ui.reset.title'),
        'sk-confirm',
        () => this.modals.pop(),
        h('p', '', kit.t(step === 1 ? 'ui.reset.body' : 'ui.reset.sure')),
        h(
          'div',
          'sk-actions',
          kit.button({ action: 'reset-cancel', label: kit.t('ui.cancel'), sound: 'uiBack', onTap: () => this.modals.pop() }),
          kit.button({
            action: step === 1 ? 'reset-continue' : 'reset-confirm',
            label: kit.t(step === 1 ? 'ui.reset.continue' : 'ui.reset.confirm'),
            className: 'sk-primary',
            onTap: () => {
              this.modals.pop();
              if (step === 1) this.confirmReset(2);
              else this.reset();
            },
          }),
        ),
      ),
    );
  }

  private reset(): void {
    const { ctx } = this.kit;
    const { settings, adsRemoved, modules } = ctx.save.data;
    ctx.save.reset();
    ctx.save.data.settings = settings;
    ctx.save.data.adsRemoved = adsRemoved;
    for (const name of ['ui', 'monetization']) if (modules[name]) ctx.save.data.modules[name] = modules[name];
    ctx.save.flush();
    this.modals.clear();
    ctx.events.emit('meta:changed', {});
    this.toast('ui.reset.done');
  }
}
