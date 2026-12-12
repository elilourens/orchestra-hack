import { type Child, h, uid } from '../core/h.ts';
import { iconButton } from './kit.ts';

export interface DialogOptions {
  title: Child;
  testid: string;
  body: Child;
  foot?: Child;
  kind?: 'modal' | 'drawer' | 'wide';
  dismissable?: boolean;
  closeLabel?: string;
  onClose?: () => void;
  host: HTMLElement;
}

export interface DialogHandle {
  el: HTMLDialogElement;
  box: HTMLElement;
  body: HTMLElement;
  open(origin?: Element | null): void;
  close(): void;
  isOpen(): boolean;
  destroy(): void;
}

function reduced(el: Element): boolean {
  return el.closest('[data-motion]')?.getAttribute('data-motion') === 'reduce';
}

export function createDialog(o: DialogOptions): DialogHandle {
  const titleId = uid('dlg-title');
  const dismissable = o.dismissable ?? true;
  const body = h('div', { class: 'ui-stack', 'data-gap': '3', style: 'min-width: 0' }, o.body);
  const box = h(
    'div',
    { class: 'ui-dialog-box' },
    h('header', { class: 'ui-dialog-head' }, h('h2', { class: 'ui-dialog-title', id: titleId }, o.title), dismissable ? iconButton('close', o.closeLabel ?? 'Close', `${o.testid}-close`, () => handle.close()) : null),
    body,
    o.foot ? h('footer', { class: 'ui-dialog-foot' }, o.foot) : null,
  );
  const el = h('dialog', { class: 'ui-dialog', 'data-kind': o.kind ?? 'modal', testid: o.testid, 'aria-labelledby': titleId }, box);
  let opener: HTMLElement | null = null;
  let closingTimer: ReturnType<typeof setTimeout> | null = null;

  const finish = () => {
    if (closingTimer) clearTimeout(closingTimer);
    closingTimer = null;
    delete el.dataset.closing;
    if (el.open) el.close();
  };

  el.addEventListener('close', () => {
    delete el.dataset.closing;
    o.onClose?.();
    if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    opener = null;
  });
  el.addEventListener('cancel', e => {
    e.preventDefault();
    if (dismissable) handle.close();
  });
  el.addEventListener('click', e => {
    if (e.target === el && dismissable) handle.close();
  });

  const handle: DialogHandle = {
    el,
    box,
    body,
    open(origin) {
      if (closingTimer) {
        clearTimeout(closingTimer);
        closingTimer = null;
        delete el.dataset.closing;
      }
      if (el.open) return;
      if (!el.isConnected) o.host.append(el);
      opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
      el.showModal();
      const src = origin ?? opener;
      if (src && src.isConnected) {
        const r = src.getBoundingClientRect();
        const b = box.getBoundingClientRect();
        box.style.setProperty('--origin', `${Math.round(r.left + r.width / 2 - b.left)}px ${Math.round(r.top + r.height / 2 - b.top)}px`);
      } else box.style.removeProperty('--origin');
    },
    close() {
      if (!el.open || el.dataset.closing !== undefined) return;
      if (reduced(el)) {
        finish();
        return;
      }
      el.dataset.closing = '';
      closingTimer = setTimeout(finish, 200);
    },
    isOpen: () => el.open && el.dataset.closing === undefined,
    destroy() {
      finish();
      el.remove();
    },
  };
  return handle;
}

export function confirmDialog(host: HTMLElement, o: { title: string; body: string; confirm: string; testid: string; danger?: boolean }, origin?: Element | null): Promise<boolean> {
  return new Promise(resolve => {
    let result = false;
    const ok = h('button', { type: 'button', class: 'ui-btn', 'data-variant': o.danger ? 'danger' : 'primary', testid: `${o.testid}-confirm` }, o.confirm);
    const cancel = h('button', { type: 'button', class: 'ui-btn', 'data-variant': 'secondary', testid: `${o.testid}-cancel` }, 'Cancel');
    const d = createDialog({
      title: o.title,
      testid: o.testid,
      host,
      body: h('p', { class: 'ui-dim' }, o.body),
      foot: [cancel, ok],
      onClose: () => {
        resolve(result);
        setTimeout(() => d.el.remove(), 0);
      },
    });
    ok.addEventListener('click', () => {
      result = true;
      d.close();
    });
    cancel.addEventListener('click', () => d.close());
    d.open(origin ?? null);
    cancel.focus();
  });
}
