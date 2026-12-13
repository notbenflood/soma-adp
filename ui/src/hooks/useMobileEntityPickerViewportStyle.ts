import { useEffect, useState, type CSSProperties } from "react";

export type MobileEntityPickerViewportStyle = CSSProperties & {
  "--mobile-entity-picker-visual-viewport-height"?: string;
};

function readVisualViewport() {
  const viewport = window.visualViewport;
  if (!viewport || !Number.isFinite(viewport.height) || viewport.height <= 0) return null;
  // A pinch-zoom changes the visual viewport without opening the keyboard.
  // Leave sizing to the browser while the user is zoomed in.
  if (viewport.scale && viewport.scale !== 1) return null;
  return { height: viewport.height, top: Math.max(0, viewport.offsetTop || 0) };
}

/** Read the visible viewport, retaining the previous bounds during keyboard transitions. */
export function useVisualViewport(enabled = true) {
  const [bounds, setBounds] = useState(() =>
    !enabled || typeof window === "undefined" ? null : readVisualViewport(),
  );

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!enabled || !viewport) return;
    const update = () => {
      const next = readVisualViewport();
      if (next !== null) setBounds(previous => (
        previous?.height === next.height && previous.top === next.top ? previous : next
      ));
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, [enabled]);

  return enabled ? bounds : null;
}

export function useVisualViewportHeight(enabled = true): number | null {
  return useVisualViewport(enabled)?.height ?? null;
}

/** Keeps mobile picker sheets inside the live viewport when a keyboard opens. */
export function useMobileEntityPickerViewportStyle(enabled = true): MobileEntityPickerViewportStyle {
  const height = useVisualViewportHeight(enabled);
  return height === null
    ? {}
    : { "--mobile-entity-picker-visual-viewport-height": `${height}px` };
}
