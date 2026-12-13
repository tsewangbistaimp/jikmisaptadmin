// Tests for the live room tools, with a fake database. Nothing real is called.
// Run with:  npx deno test --node-modules-dir=none supabase/functions/_shared/assistant/
import { assert, assertEquals } from "jsr:@std/assert@1";
import { nepalToday, parseDate, type Room, type RoomRepo, runTool } from "./tools.ts";

const NOW = new Date("2026-12-13T09:30:00Z"); // 13 Dec, 15:15 in Nepal

const ROOMS: Room[] = [
  { id: "r101", room_number: "101", room_type: "Single Studio", price: 2500, status: "available" },
  { id: "r102", room_number: "102", room_type: "Double Studio", price: 3500, status: "occupied" },
  { id: "r201", room_number: "201", room_type: "Double Studio", price: 3600, status: "available" },
  { id: "r301", room_number: "301", room_type: "Family 2BHK", price: 6000, status: "maintenance" },
];

function fakeRepo(opts: { booked?: string[]; fail?: boolean } = {}) {
  const priceCalls: string[] = [];
  const repo: RoomRepo = {
    listRooms: () => (opts.fail ? Promise.reject(new Error("db down")) : Promise.resolve(ROOMS)),
    isRoomFree: (id) => Promise.resolve(!(opts.booked ?? []).includes(id)),
    stayPrice: (id, ci, co) => {
      priceCalls.push(id);
      const nights = (Date.parse(co) - Date.parse(ci)) / 86_400_000;
      const room = ROOMS.find((r) => r.id === id)!;
      // Pretend the database uses a monthly rate from 30 nights.
      return Promise.resolve(
        nights >= 30
          ? { nights, pricing_method: "monthly", total_amount: 1234.5 * nights }
          : { nights, pricing_method: "daily", total_amount: room.price * nights },
      );
    },
  };
  return { repo, priceCalls };
}

const parse = (s: string) => JSON.parse(s);

Deno.test("today in Nepal is UTC + 5:45", () => {
  assertEquals(nepalToday(NOW), "2026-12-13");
  assertEquals(nepalToday(new Date("2026-12-13T18:20:00Z")), "2026-12-14"); // 00:05 next day in Nepal
});

Deno.test("only real YYYY-MM-DD dates are accepted", () => {
  assert(parseDate("2026-12-20"));
  for (const bad of ["2026-02-30", "20-12-2026", "2026-12-20T00:00", "", 20261220, null]) {
    assertEquals(parseDate(bad), null, String(bad));
  }
});

Deno.test("list_rooms gives number, type and nightly price, without maintenance rooms or ids", async () => {
  const r = await runTool("list_rooms", {}, fakeRepo().repo, NOW);
  assertEquals(r.isError, false);
  const data = parse(r.content);
  assertEquals(data.rooms, [
    { room_number: "101", room_type: "Single Studio", nightly_price_npr: 2500 },
    { room_number: "102", room_type: "Double Studio", nightly_price_npr: 3500 },
    { room_number: "201", room_type: "Double Studio", nightly_price_npr: 3600 },
  ]);
  assert(!r.content.includes("r101"));
});

Deno.test("check_availability returns free rooms with the database's price, unchanged", async () => {
  const { repo } = fakeRepo({ booked: ["r101"] });
  const r = await runTool("check_availability", { check_in: "2026-12-20", check_out: "2026-12-23" }, repo, NOW);
  assertEquals(r.isError, false);
  const data = parse(r.content);
  assertEquals(data.nights, 3);
  assertEquals(data.free_rooms, [
    { room_number: "102", room_type: "Double Studio", nights: 3, pricing: "nightly rate", total_price_npr: 10500 },
    { room_number: "201", room_type: "Double Studio", nights: 3, pricing: "nightly rate", total_price_npr: 10800 },
  ]);
});

Deno.test("a room currently 'occupied' is still offered for future dates if it has no booking then", async () => {
  const r = await runTool("check_availability", { check_in: "2026-12-20", check_out: "2026-12-21" }, fakeRepo().repo, NOW);
  assert(parse(r.content).free_rooms.some((x: { room_number: string }) => x.room_number === "102"));
});

Deno.test("maintenance rooms are never offered, and their price is never asked", async () => {
  const { repo, priceCalls } = fakeRepo();
  const r = await runTool("check_availability", { check_in: "2026-12-20", check_out: "2026-12-21" }, repo, NOW);
  assert(!parse(r.content).free_rooms.some((x: { room_number: string }) => x.room_number === "301"));
  assert(!priceCalls.includes("r301"));
});

Deno.test("room_type filters by word, case-insensitive", async () => {
  const r = await runTool(
    "check_availability",
    { check_in: "2026-12-20", check_out: "2026-12-21", room_type: "DOUBLE" },
    fakeRepo().repo,
    NOW,
  );
  assertEquals(parse(r.content).free_rooms.map((x: { room_number: string }) => x.room_number), ["102", "201"]);
});

Deno.test("an unknown room type lists the real types instead of guessing", async () => {
  const r = await runTool(
    "check_availability",
    { check_in: "2026-12-20", check_out: "2026-12-21", room_type: "penthouse" },
    fakeRepo().repo,
    NOW,
  );
  const data = parse(r.content);
  assertEquals(data.free_rooms, []);
  assert(data.note.includes("Single Studio, Double Studio"));
  assert(!data.note.includes("Family 2BHK")); // under maintenance
});

Deno.test("long stays use the database's monthly price", async () => {
  const r = await runTool("check_availability", { check_in: "2026-12-20", check_out: "2027-01-19" }, fakeRepo().repo, NOW);
  const first = parse(r.content).free_rooms[0];
  assertEquals(first.pricing, "monthly rate");
  assertEquals(first.total_price_npr, 1234.5 * 30);
});

Deno.test("no free rooms gives an empty list", async () => {
  const r = await runTool(
    "check_availability",
    { check_in: "2026-12-20", check_out: "2026-12-21" },
    fakeRepo({ booked: ["r101", "r102", "r201"] }).repo,
    NOW,
  );
  assertEquals(parse(r.content).free_rooms, []);
});

Deno.test("bad dates are rejected before the database is asked", async () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ check_in: "2026-12-12", check_out: "2026-12-14" }, "past"],
    [{ check_in: "2026-12-20", check_out: "2026-12-20" }, "after"],
    [{ check_in: "2026-12-20", check_out: "2026-12-19" }, "after"],
    [{ check_in: "2028-01-01", check_out: "2028-01-02" }, "one year"],
    [{ check_in: "2026-12-20", check_out: "2028-01-02" }, "longer than one year"],
    [{ check_in: "20 Dec", check_out: "2026-12-23" }, "YYYY-MM-DD"],
    [{ check_in: "2026-12-20" }, "YYYY-MM-DD"],
  ];
  for (const [input, expected] of cases) {
    const { repo, priceCalls } = fakeRepo();
    const r = await runTool("check_availability", input, repo, NOW);
    assertEquals(r.isError, true, JSON.stringify(input));
    assert(r.content.includes(expected), `${JSON.stringify(input)} -> ${r.content}`);
    assertEquals(priceCalls.length, 0);
  }
});

Deno.test("today is allowed as check-in", async () => {
  const r = await runTool("check_availability", { check_in: "2026-12-13", check_out: "2026-12-14" }, fakeRepo().repo, NOW);
  assertEquals(r.isError, false);
});

Deno.test("a database failure becomes an error result that says not to guess", async () => {
  const r = await runTool("list_rooms", {}, fakeRepo({ fail: true }).repo, NOW);
  assertEquals(r.isError, true);
  assert(r.content.includes("Do not guess"));
});

Deno.test("an unknown tool is refused", async () => {
  const r = await runTool("create_booking", {}, fakeRepo().repo, NOW);
  assertEquals(r.isError, true);
});
