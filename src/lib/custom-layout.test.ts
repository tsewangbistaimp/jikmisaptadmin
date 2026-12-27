import { afterEach, expect, it, vi } from "vitest";
import { addItem, applySaved, loadLayout, moveItem, removeItem, saveLayout } from "@/lib/custom-layout";

const standard = { today: ["a", "b", "c"], money: ["d"] };

afterEach(() => vi.unstubAllGlobals());

it("moves an item before or after another one, also into another zone", () => {
  expect(moveItem(standard, "today", "a", { zone: "today", id: "c", after: true }).today).toEqual(["b", "c", "a"]);
  expect(moveItem(standard, "today", "c", { zone: "today", id: "a", after: false }).today).toEqual(["c", "a", "b"]);
  expect(moveItem(standard, "today", "b", { zone: "money", id: "d", after: false })).toEqual({ today: ["a", "c"], money: ["b", "d"] });
  expect(moveItem({ ...standard, money: [] }, "today", "a", { zone: "money", id: null, after: false }).money).toEqual(["a"]);
  expect(moveItem(standard, "today", "a", { zone: "today", id: "a", after: true })).toEqual(standard);
});

it("adds an item once", () => {
  expect(addItem(standard, "money", "a").money).toEqual(["d", "a"]);
  expect(addItem(standard, "money", "d")).toEqual(standard);
});

it("keeps removed items away, shows new ones and forgets ones that are gone", () => {
  const saved = { zones: removeItem(standard, "today", "b"), known: standard };
  expect(applySaved(standard, saved).today).toEqual(["a", "c"]);
  expect(applySaved({ today: ["a", "b", "new"], money: ["d"] }, saved).today).toEqual(["a", "new"]);
  expect(applySaved(standard, undefined)).toBe(standard);
});

it("saves for each staff member and ignores damaged storage", () => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
  const cards = { zones: { today: ["b"], money: [] }, known: standard };
  saveLayout("one", { cards });
  expect(loadLayout("one").cards).toEqual(cards);
  expect(loadLayout("two").cards).toBeUndefined();
  saveLayout("one", {});
  expect(store.size).toBe(0);
  for (const bad of ["{", "null", "3", '{"cards":{"zones":{"today":"a"},"known":{}}}']) {
    store.set("jikmis-layout:one", bad);
    expect(loadLayout("one").cards).toBeUndefined();
  }
});
