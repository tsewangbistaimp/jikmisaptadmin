import * as React from "react";

/** True while the screen matches a CSS media query, like "(min-width: 1024px)". */
export function useMediaQuery(query: string): boolean {
  const subscribe = React.useCallback(
    (changed: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", changed);
      return () => list.removeEventListener("change", changed);
    },
    [query],
  );
  return React.useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}
