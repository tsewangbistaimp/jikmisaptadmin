import { describe, expect, it } from "vitest";
import { isUnconfirmed } from "@/lib/saving";
import { fetchAll } from "@/lib/fetch-all";

describe("isUnconfirmed", () => {
  it("is true when no clear answer came", () => {
    expect(isUnconfirmed({ error: { code: "" }, status: 0 })).toBe(true); // offline or timed out
    expect(isUnconfirmed({ error: {}, status: 504 })).toBe(true); // gateway gave up
  });
  it("is false when it worked, or the database said no", () => {
    expect(isUnconfirmed({ error: null, status: 200 })).toBe(false);
    expect(isUnconfirmed({ error: { code: "P0001" }, status: 400 })).toBe(false);
  });
});

describe("fetchAll", () => {
  const table = Array.from({ length: 2_500 }, (_, i) => ({ id: String(i), amount: 1 }));
  const page = (from: number, to: number) => Promise.resolve({ data: table.slice(from, to + 1), error: null });

  it("loads more than 1,000 rows", async () => {
    expect(await fetchAll(page)).toHaveLength(2_500);
    expect(await fetchAll(page, { max: 150 })).toHaveLength(150);
  });
  it("never gives half of the rows", async () => {
    const failing = (from: number, to: number) => (from === 0 ? page(from, to) : Promise.resolve({ data: null, error: { message: "lost" } }));
    await expect(fetchAll(failing)).rejects.toThrow("lost");
  });
});
