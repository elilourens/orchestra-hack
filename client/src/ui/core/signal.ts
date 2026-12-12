export type Unsubscribe = () => void;

export class Signal<T> {
  private value: T;
  private readonly subs = new Set<(v: T, prev: T) => void>();
  constructor(initial: T) {
    this.value = initial;
  }
  get(): T {
    return this.value;
  }
  set(next: T): void {
    if (Object.is(next, this.value)) return;
    const prev = this.value;
    this.value = next;
    for (const fn of [...this.subs]) fn(next, prev);
  }
  update(fn: (v: T) => T): void {
    this.set(fn(this.value));
  }
  subscribe(fn: (v: T, prev: T) => void, immediate = true): Unsubscribe {
    this.subs.add(fn);
    if (immediate) fn(this.value, this.value);
    return () => {
      this.subs.delete(fn);
    };
  }
}

export class Bus<E extends Record<string, unknown>> {
  private readonly subs = new Map<keyof E, Set<(payload: never) => void>>();
  on<K extends keyof E>(type: K, fn: (payload: E[K]) => void): Unsubscribe {
    let set = this.subs.get(type);
    if (!set) {
      set = new Set();
      this.subs.set(type, set);
    }
    set.add(fn as (payload: never) => void);
    return () => {
      set.delete(fn as (payload: never) => void);
    };
  }
  emit<K extends keyof E>(type: K, payload: E[K]): void {
    const set = this.subs.get(type);
    if (!set) return;
    for (const fn of [...set]) (fn as (p: E[K]) => void)(payload);
  }
}

export class Scope {
  private readonly fns: Unsubscribe[] = [];
  add(fn: Unsubscribe): void {
    this.fns.push(fn);
  }
  listen<K extends keyof WindowEventMap>(target: Window, type: K, fn: (e: WindowEventMap[K]) => void, opts?: AddEventListenerOptions): void;
  listen<K extends keyof DocumentEventMap>(target: Document, type: K, fn: (e: DocumentEventMap[K]) => void, opts?: AddEventListenerOptions): void;
  listen(target: EventTarget, type: string, fn: (e: Event) => void, opts?: AddEventListenerOptions): void {
    target.addEventListener(type, fn, opts);
    this.fns.push(() => target.removeEventListener(type, fn, opts));
  }
  dispose(): void {
    while (this.fns.length) this.fns.pop()!();
  }
}
