/** Which items are in each part of the screen, in order: a dashboard tab with its cards, or a menu group with its pages. */
export type Zones = Record<string, string[]>;

export interface SavedLayout {
  zones: Zones;
  /** The standard zones on the day this was saved. Anything newer is shown, not mistaken for something staff removed. */
  known: Zones;
}

export interface DropSpot {
  zone: string;
  /** The item to drop next to. null means the zone is empty. */
  id: string | null;
  after: boolean;
}

/** What to show: the saved order, without items that no longer exist and with items added to the app since. */
export function applySaved(standard: Zones, saved: SavedLayout | undefined): Zones {
  if (!saved) return standard;
  const exists = new Set(Object.values(standard).flat());
  const zones: Zones = {};
  for (const [zone, ids] of Object.entries(standard)) {
    const kept = (saved.zones[zone] ?? []).filter((id) => exists.has(id));
    const added = ids.filter((id) => !saved.known[zone]?.includes(id) && !kept.includes(id));
    zones[zone] = [...kept, ...added];
  }
  return zones;
}

export function moveItem(zones: Zones, from: string, id: string, spot: DropSpot): Zones {
  if (from === spot.zone && id === spot.id) return zones;
  const next = removeItem(zones, from, id);
  const target = [...next[spot.zone]];
  const at = spot.id === null ? -1 : target.indexOf(spot.id);
  target.splice(at < 0 ? target.length : at + (spot.after ? 1 : 0), 0, id);
  return { ...next, [spot.zone]: target };
}

export function removeItem(zones: Zones, zone: string, id: string): Zones {
  return { ...zones, [zone]: zones[zone].filter((other) => other !== id) };
}

export function addItem(zones: Zones, zone: string, id: string): Zones {
  return zones[zone].includes(id) ? zones : { ...zones, [zone]: [...zones[zone], id] };
}

/** The dashboard cards and the menu of one staff member. A missing part is the standard one. */
export interface StaffLayout {
  cards?: SavedLayout;
  menu?: SavedLayout;
}

const storageKey = (staffId: string) => `jikmis-layout:${staffId}`;

const isZones = (value: unknown): value is Zones =>
  typeof value === "object" &&
  value !== null &&
  Object.values(value).every((ids) => Array.isArray(ids) && ids.every((id) => typeof id === "string"));

function readPart(value: unknown): SavedLayout | undefined {
  const part = value as Partial<SavedLayout> | null | undefined;
  return isZones(part?.zones) && isZones(part.known) ? { zones: part.zones, known: part.known } : undefined;
}

/** The layout this staff member saved in this browser. Storage may be blocked or damaged: then it is the standard one. */
export function loadLayout(staffId: string): StaffLayout {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(staffId)) ?? "null") as Record<string, unknown> | null;
    return { cards: readPart(saved?.cards), menu: readPart(saved?.menu) };
  } catch {
    return {};
  }
}

export function saveLayout(staffId: string, layout: StaffLayout) {
  try {
    if (layout.cards || layout.menu) localStorage.setItem(storageKey(staffId), JSON.stringify(layout));
    else localStorage.removeItem(storageKey(staffId));
  } catch {
    // The layout then lasts until the page is closed.
  }
}
