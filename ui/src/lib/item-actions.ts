import { useCallback, type Ref } from "react";

const scopeSelector = "[data-item-actions]";
const triggerSelector = "[data-item-actions-trigger]";
const openMenuEvent = "paperclip:open-item-actions";

export function useItemActionsTrigger(open: (() => void) | null, ref?: Ref<HTMLButtonElement>) {
  return useCallback((trigger: HTMLButtonElement | null) => {
    const cleanupRef = typeof ref === "function" ? ref(trigger) : undefined;
    if (ref && typeof ref !== "function") ref.current = trigger;
    if (open && trigger) trigger.addEventListener(openMenuEvent, open);
    return () => {
      if (open && trigger) trigger.removeEventListener(openMenuEvent, open);
      if (typeof cleanupRef === "function") cleanupRef();
      else if (typeof ref === "function") ref(null);
      else if (ref) ref.current = null;
    };
  }, [open, ref]);
}

export function openItemActions(event: MouseEvent) {
  if (event.defaultPrevented || !(event.target instanceof Element)) return;
  const target = event.target;
  const scope = target.closest(scopeSelector);
  if (!scope) return;

  // A nested item owns its own menu. Other controls retain native behavior.
  const control = target.closest("button, a[data-slot=button], input, textarea, select, [contenteditable], [role=menuitem], [role=checkbox], [role=combobox], [role=switch], [data-item-actions-ignore]");
  if (control && scope.contains(control) && !control.matches(triggerSelector)) return;

  const triggers = Array.from(scope.querySelectorAll<HTMLElement>(triggerSelector))
    .filter(trigger => trigger.closest(scopeSelector) === scope &&
      !trigger.closest("[hidden]") && (trigger.checkVisibility?.({ visibilityProperty: true }) ?? true));
  const [trigger] = triggers;
  if (triggers.length !== 1 || !trigger || trigger.matches(":disabled, [aria-disabled=true]")) return;

  event.preventDefault();
  trigger.dispatchEvent(new Event(openMenuEvent));
}
