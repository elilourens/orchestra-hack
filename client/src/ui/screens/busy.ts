import { h } from '../core/h.ts';

export async function withBusy<T>(btn: HTMLButtonElement, work: () => Promise<T>): Promise<T> {
  const spin = h('span', { class: 'ui-spinner', 'aria-hidden': 'true' });
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  const firstIcon = btn.querySelector('.ui-icon');
  if (firstIcon) firstIcon.replaceWith(spin);
  else btn.prepend(spin);
  try {
    return await work();
  } finally {
    if (firstIcon) spin.replaceWith(firstIcon);
    else spin.remove();
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
  }
}
