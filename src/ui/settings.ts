/** Settings, remove-ads and the small information panels. */
import { detectTier } from '../core/quality';
import type { PurchaseOutcome } from '../core/types';
import type { Settings } from '../core/save';
import { h, iconEl } from './dom';
import { dialog, type Kit, type Modals } from './kit';

export class SettingsUi {
  /** Message key shown under the store buttons. */
  private storeMessage = '';
  private storeBusy = false;

  constructor(
    private kit: Kit,
    private modals: Modals,
    private toast: (key: string) => void,
  ) {}

  openSettings(): void {
    this.storeMessage = '';
    this.modals.push(() => this.buildSettings());
  }

  openRemoveAds(): void {
    this.storeMessage = '';
    this.modals.push(() => {
      const kit = this.kit;
      return dialog(
        kit,
        kit.t('ui.ads.remove'),
        'sk-ads',
        () => this.modals.pop(),
        h('div', 'sk-scroll', h('p', 'sk-lead', kit.t('ui.ads.pitch')), this.storeBlock()),
      );
    });
  }

  private openText(titleKey: string, bodyKey: string): void {
    this.modals.push(() =>
      dialog(
        this.kit,
        this.kit.t(titleKey),
        'sk-text',
        () => this.modals.pop(),
        h('div', 'sk-scroll', h('p', '', this.kit.t(bodyKey))),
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
        kit.button({ action: 'remove-ads-buy', label: kit.t('ui.ads.remove'), disabled: true, className: 'sk-primary', onTap: () => {} }),
        kit.button({ action: 'restore-purchase', label: kit.t('ui.ads.restore'), disabled: true, onTap: () => {} }),
        h('p', 'sk-note', kit.t('ui.ads.androidOnly')),
      );
      return block;
    }
    block.append(
      kit.button({
        action: 'remove-ads-buy',
        label: kit.t('ui.ads.buy', { price: money.getRemoveAdsPrice() }),
        className: 'sk-primary',
        disabled: this.storeBusy,
        onTap: () => void this.purchase(),
      }),
      kit.button({
        action: 'restore-purchase',
        label: kit.t('ui.ads.restore'),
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
  ): HTMLElement {
    const group = h('div', 'sk-seg');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    for (const [value, text] of options) {
      const button = this.kit.button({
        action: `${action}-${value}`,
        label: text,
        onTap: () => {
          pick(value);
          this.modals.refresh();
        },
      });
      button.setAttribute('aria-pressed', String(value === current));
      group.append(button);
    }
    return h('div', 'sk-row', h('span', 'sk-row-label', label), group);
  }

  private slider(action: string, label: string, min: number, max: number, value: number, write: (s: Settings, v: number) => void): HTMLElement {
    const input = h('input', 'sk-range');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = '0.05';
    input.value = String(value);
    input.dataset.action = action;
    input.setAttribute('aria-label', label);
    const shown = h('output', 'sk-range-value', `${Math.round(value * 100)}%`);
    input.addEventListener('input', () => {
      const next = Number(input.value);
      shown.textContent = `${Math.round(next * 100)}%`;
      this.apply((s) => write(s, next));
    });
    return h('div', 'sk-row', h('span', 'sk-row-label', label), h('div', 'sk-slider', input, shown));
  }

  private buildSettings(): HTMLElement {
    const kit = this.kit;
    const ctx = kit.ctx;
    const s = ctx.save.data.settings;
    const t = (key: string) => kit.t(key);
    const onOff: [boolean, string][] = [
      [true, t('ui.set.on')],
      [false, t('ui.set.off')],
    ];
    const group = (title: string, ...rows: HTMLElement[]) => h('div', 'sk-group', h('h3', '', title), ...rows);

    const body = h(
      'div',
      'sk-scroll sk-settings-body',
      group(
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
          },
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
      ),
      group(
        t('ui.set.sound'),
        this.slider('volume-master', t('ui.set.master'), 0, 1, s.masterVolume, (st, v) => (st.masterVolume = v)),
        this.slider('volume-music', t('ui.set.music'), 0, 1, s.musicVolume, (st, v) => (st.musicVolume = v)),
        this.slider('volume-sfx', t('ui.set.sfx'), 0, 1, s.sfxVolume, (st, v) => (st.sfxVolume = v)),
        this.segmented('haptics', t('ui.set.haptics'), onOff, s.haptics, (v) => this.apply((st) => (st.haptics = v))),
      ),
      group(
        t('ui.set.controls'),
        this.slider('sensitivity', t('ui.set.sensitivity'), 0.4, 2, s.sensitivity, (st, v) => (st.sensitivity = v)),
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

    const links = h('div', 'sk-links');
    links.append(
      kit.button({
        action: 'privacy-options',
        label: t('ui.set.privacyOptions'),
        disabled: !ctx.monetization.available,
        onTap: () => void ctx.monetization.openPrivacyOptions().catch(() => this.toast('ui.ads.unavailable')),
      }),
      kit.button({ action: 'privacy-policy', label: t('ui.set.privacy'), onTap: () => this.openText('ui.set.privacy', 'ui.privacy.body') }),
      kit.button({ action: 'credits', label: t('ui.set.credits'), onTap: () => this.openText('ui.set.credits', 'ui.credits.body') }),
    );
    // Never offer a wipe while an expedition is in progress.
    if (ctx.flow.state === 'menu' || ctx.flow.state === 'camp') {
      links.append(kit.button({ action: 'reset-progress', label: t('ui.set.reset'), className: 'sk-danger', onTap: () => this.confirmReset(1) }));
    }
    body.append(group(t('ui.set.purchases'), this.storeBlock(), links));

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
