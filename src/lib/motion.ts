// ============================================================================
// Shared animation tokens — the single source of truth for timing, easing,
// and reusable Framer Motion variants across the whole app. Keeping these
// centralized means every component that imports from here automatically
// stays consistent (same speed/feel) instead of hand-rolled one-off values.
//
// Timing scale (ms), per the app's animation spec:
//   fast    160   — micro state changes (icon, tiny hover, press)
//   normal  260   — default interactive transitions (buttons, badges)
//   medium  260   — card and dialog entrances
//   slow    400   — pages and larger surfaces (drawers, sheets)
// ============================================================================

export const DURATION = {
  fast: 0.16,
  normal: 0.26,
  medium: 0.26,
  slow: 0.4,
} as const;

// Framer Motion transition presets
export const EASE_OUT = [0.215, 0.61, 0.355, 1] as const; // calm ease-out, same as the guest website
export const SPRING_SNAPPY = { type: "spring", stiffness: 420, damping: 32, mass: 0.7 } as const;
export const SPRING_SOFT = { type: "spring", stiffness: 300, damping: 30, mass: 0.8 } as const;

// ---------------------------------------------------------------------------
// Page transitions (AppLayout)
// ---------------------------------------------------------------------------
export const pageVariants = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0, transition: { duration: DURATION.slow, ease: EASE_OUT } },
  exit: { opacity: 0, y: -8, transition: { duration: DURATION.fast, ease: EASE_OUT } },
};

// ---------------------------------------------------------------------------
// Card / surface entrance (fade + slide up)
// ---------------------------------------------------------------------------
export const fadeUp = {
  initial: { opacity: 0, y: 18 },
  animate: { opacity: 1, y: 0, transition: { duration: DURATION.medium, ease: EASE_OUT } },
};

// ---------------------------------------------------------------------------
// Modal / dropdown scale-in
// ---------------------------------------------------------------------------
export const scaleFade = {
  initial: { opacity: 0, scale: 0.95 },
  animate: { opacity: 1, scale: 1, transition: { duration: DURATION.normal, ease: EASE_OUT } },
  exit: { opacity: 0, scale: 0.95, transition: { duration: DURATION.fast, ease: EASE_OUT } },
};

export const backdropFade = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: DURATION.normal } },
  exit: { opacity: 0, transition: { duration: DURATION.fast } },
};

// ---------------------------------------------------------------------------
// Bottom sheet (mobile) — slide up + fade
// ---------------------------------------------------------------------------
export const sheetVariants = {
  initial: { opacity: 0, y: 24 },
  animate: { opacity: 1, y: 0, transition: { duration: DURATION.slow, ease: EASE_OUT } },
  exit: { opacity: 0, y: 24, transition: { duration: DURATION.normal, ease: EASE_OUT } },
};

// ---------------------------------------------------------------------------
// Dropdown / menu panel — fade + scale + slight slide
// ---------------------------------------------------------------------------
export const dropdownVariants = {
  initial: { opacity: 0, scale: 0.96, y: -4 },
  animate: { opacity: 1, scale: 1, y: 0, transition: { duration: DURATION.normal, ease: EASE_OUT } },
  exit: { opacity: 0, scale: 0.96, y: -4, transition: { duration: DURATION.fast, ease: EASE_OUT } },
};

// ---------------------------------------------------------------------------
// Stagger containers — table rows, card grids, legend lists
// ---------------------------------------------------------------------------
export const staggerContainer = (staggerMs = 30) => ({
  initial: {},
  animate: { transition: { staggerChildren: staggerMs / 1000 } },
});

export const staggerItem = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0, transition: { duration: DURATION.normal, ease: EASE_OUT } },
};
