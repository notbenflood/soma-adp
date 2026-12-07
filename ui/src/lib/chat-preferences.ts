import { useSyncExternalStore } from "react";

const SEND_ON_ENTER_KEY = "paperclip.chat.sendOnEnter";
const listeners = new Set<() => void>();
let sessionOverride: boolean | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === SEND_ON_ENTER_KEY || event.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function getSendOnEnter() {
  if (sessionOverride !== undefined) return sessionOverride;
  try {
    return window.localStorage.getItem(SEND_ON_ENTER_KEY) !== "false";
  } catch {
    return true;
  }
}

export function setChatSendOnEnter(enabled: boolean) {
  try {
    window.localStorage.setItem(SEND_ON_ENTER_KEY, String(enabled));
    sessionOverride = undefined;
  } catch {
    sessionOverride = enabled;
  }
  listeners.forEach((listener) => listener());
}

export function useChatSendOnEnter() {
  return useSyncExternalStore(subscribe, getSendOnEnter, () => true);
}
