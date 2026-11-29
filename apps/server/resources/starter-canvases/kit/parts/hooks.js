// Canvas hooks for Preact.
//   import { useCanvasState, useCall, useThemeTokens } from "./~lib/personal/kit/parts/hooks.js";
import { useCallback, useEffect, useRef, useState } from "./preact.js";
import { onThemeChange, tokens } from "./theme.js";

/** `[state, setState]` for the canvas's shared state. `setState(patch)` deep-merges; `null` deletes a key. */
export function useCanvasState() {
  const [state, set] = useState(canvas.state);
  // onState replays the current state on subscribe, which covers a change between render and effect.
  useEffect(() => canvas.onState(set), []);
  return [state, canvas.setState];
}

/**
 * Calls a canvas function on mount, when `name` or `args` change, and every `every` ms.
 * Ticks are skipped while the document is hidden (one runs when it shows again) and never overlap.
 * `loading` is true for the first call and for `refresh()`, not for background ticks. A failed
 * call keeps the last `data` and sets `error`.
 */
export function useCall(name, args, { every } = {}) {
  const [result, setResult] = useState({ data: undefined, error: undefined, loading: true });
  const run = useRef();
  const key = JSON.stringify(args ?? null);
  useEffect(() => {
    let live = true;
    let busy = false;
    const tick = async (force) => {
      if (busy || (document.hidden && force !== true)) return;
      busy = true;
      if (force === true) setResult((r) => (r.loading ? r : { ...r, loading: true }));
      try {
        await canvas.ready;
        const data = await canvas.call(name, args);
        if (live) setResult({ data, error: undefined, loading: false });
      } catch (error) {
        if (live) setResult((r) => ({ data: r.data, error, loading: false }));
      } finally {
        busy = false;
      }
    };
    run.current = () => tick(true);
    tick(true);
    if (!(every > 0)) return () => { live = false; };
    const timer = setInterval(tick, every);
    const onShow = () => tick();
    document.addEventListener("visibilitychange", onShow);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [name, key, every]);
  const refresh = useCallback(() => run.current(), []);
  return { ...result, refresh };
}

/** The theme colours as hex, keyed by name (`tokens()` from theme.js). Re-renders on theme change. */
export function useThemeTokens() {
  const [value, set] = useState(tokens);
  useEffect(() => {
    // The theme may have changed between the first render and this subscription.
    const now = tokens();
    if (JSON.stringify(now) !== JSON.stringify(value)) set(now);
    return onThemeChange(set);
  }, []);
  return value;
}
