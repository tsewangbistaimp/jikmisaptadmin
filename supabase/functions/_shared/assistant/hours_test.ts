import { assert, assertEquals } from "jsr:@std/assert@1";
import { hoursNote, nightToolNote, receptionHours } from "./hours.ts";

// Nepal is UTC+5:45: 02:15 UTC = 08:00 Nepal, 16:15 UTC = 22:00 Nepal.
Deno.test("open from opening time up to (not including) closing time, Nepal time", () => {
  assertEquals(receptionHours(new Date("2026-12-13T02:14:00Z"), "08:00:00", "22:00:00").open, false); // 07:59
  assertEquals(receptionHours(new Date("2026-12-13T02:15:00Z"), "08:00:00", "22:00:00").open, true); // 08:00
  assertEquals(receptionHours(new Date("2026-12-13T16:14:00Z"), "08:00:00", "22:00:00").open, true); // 21:59
  assertEquals(receptionHours(new Date("2026-12-13T16:15:00Z"), "08:00:00", "22:00:00").open, false); // 22:00
});

Deno.test("hours from the settings are used; missing or bad hours fall back to 08:00 to 22:00", () => {
  const h = receptionHours(new Date("2026-12-13T03:15:00Z"), "09:30:00", "18:00:00"); // 09:00 Nepal
  assertEquals(h, { open: false, opens: "09:30", closes: "18:00" });
  assertEquals(receptionHours(new Date("2026-12-13T03:15:00Z")), { open: true, opens: "08:00", closes: "22:00" });
  assertEquals(receptionHours(new Date("2026-12-13T03:15:00Z"), "nonsense", "25:00").opens, "08:00");
  // Closing before opening is not allowed: defaults are used.
  assertEquals(receptionHours(new Date("2026-12-13T03:15:00Z"), "20:00", "07:00").closes, "22:00");
});

Deno.test("notes: open says open; closed says when reception replies and to give WhatsApp", () => {
  const open = receptionHours(new Date("2026-12-13T09:30:00Z"));
  const closed = receptionHours(new Date("2026-12-13T18:00:00Z"));
  assert(hoursNote(open).startsWith("Reception is open now"));
  assertEquals(nightToolNote(open), null);
  assert(hoursNote(closed).includes("CLOSED"));
  assert(nightToolNote(closed)!.includes("after 08:00"));
  assert(nightToolNote(closed)!.includes("WhatsApp"));
});
