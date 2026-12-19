import type { XPlayConfig } from '../shared/types';

export function installKeepAlivePatch(
  getConfig: () => XPlayConfig,
  isStreamActive: () => boolean,
): void {
  const nativeAddEventListener = Document.prototype.addEventListener;
  Document.prototype.addEventListener = function (
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) {
    if (!listener) {
      return;
    }
    if (
      (type === 'visibilitychange' || type === 'webkitvisibilitychange') &&
      typeof listener === 'function'
    ) {
      const wrapped: EventListener = function (this: Document, event: Event) {
        const cfg = getConfig();
        if (cfg.enabled && cfg.preventBlurPause && isStreamActive()) {
          return;
        }
        return listener.call(this, event);
      };
      return nativeAddEventListener.call(this, type, wrapped, options);
    }
    return nativeAddEventListener.call(this, type, listener, options);
  };

  const nativeWindowAdd = Window.prototype.addEventListener;
  Window.prototype.addEventListener = function (
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) {
    if (!listener) {
      return;
    }
    if (type === 'blur' && typeof listener === 'function') {
      const wrapped: EventListener = function (this: Window, event: Event) {
        const cfg = getConfig();
        if (cfg.enabled && cfg.preventBlurPause && isStreamActive()) {
          return;
        }
        return listener.call(this, event);
      };
      return nativeWindowAdd.call(this, type, wrapped, options);
    }
    return nativeWindowAdd.call(this, type, listener, options);
  };

  const nativeHiddenDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
  if (nativeHiddenDesc?.get) {
    Object.defineProperty(Document.prototype, 'hidden', {
      configurable: true,
      get() {
        const cfg = getConfig();
        if (cfg.enabled && cfg.preventBlurPause && isStreamActive()) {
          return false;
        }
        return nativeHiddenDesc.get!.call(this);
      },
    });
  }
}
