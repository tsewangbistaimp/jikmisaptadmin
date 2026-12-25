import { describe, expect, it } from "vitest";
import { canCheckIn, freePeriods, leavesToday, occupiedRoomIds, roomStatusToday } from "@/lib/stays";

const today = "2027-01-10";
const stay = (check_in: string, check_out: string, booking_status = "confirmed", room_id = "a") => ({
  check_in,
  check_out,
  booking_status,
  room_id,
});

describe("occupied rooms", () => {
  it("counts confirmed and checked-in stays that cover the day", () => {
    const rooms = occupiedRoomIds(
      [
        stay("2027-01-10", "2027-01-12", "confirmed", "arrives today"),
        stay("2027-01-08", "2027-01-11", "checked_in", "staying"),
        stay("2027-01-08", "2027-01-10", "checked_in", "leaves today"),
        stay("2027-01-11", "2027-01-12", "confirmed", "arrives tomorrow"),
        stay("2027-01-08", "2027-01-12", "checked_out", "left early"),
        stay("2027-01-08", "2027-01-12", "cancelled", "cancelled"),
        stay("2027-01-08", "2027-01-12", "pending_approval", "request"),
      ],
      today
    );
    expect([...rooms]).toEqual(["arrives today", "staying"]);
  });

  it("shows a booking of today before the saved status", () => {
    expect(roomStatusToday("available", true)).toBe("occupied");
    expect(roomStatusToday("cleaning", true)).toBe("occupied");
    expect(roomStatusToday("cleaning", false)).toBe("cleaning");
    expect(roomStatusToday("maintenance", false)).toBe("maintenance");
    expect(roomStatusToday("occupied", false)).toBe("available");
  });
});

describe("the free periods of a room", () => {
  const from = (day: string) => ({ from: day, to: null });
  it.each([
    ["no bookings", [], [from(today)]],
    ["only a future booking", [stay("2027-01-20", "2027-02-20")], [{ from: today, to: "2027-01-20" }, from("2027-02-20")]],
    ["the guest leaves today", [stay("2027-01-05", "2027-01-10")], [from(today)]],
    ["free on the check-out day itself", [stay("2027-01-08", "2027-01-12")], [from("2027-01-12")]],
    ["the next guest arrives that day", [stay("2027-01-12", "2027-01-15"), stay("2027-01-08", "2027-01-12")], [from("2027-01-15")]],
    [
      "a guest now and another one later",
      [stay("2027-01-20", "2027-02-20"), stay("2027-01-08", "2027-01-14")],
      [{ from: "2027-01-14", to: "2027-01-20" }, from("2027-02-20")],
    ],
    ["one free night between two stays", [stay("2027-01-08", "2027-01-12"), stay("2027-01-13", "2027-01-15")], [{ from: "2027-01-12", to: "2027-01-13" }, from("2027-01-15")]],
    ["a short stay inside a long one", [stay("2027-01-08", "2027-01-30"), stay("2027-01-12", "2027-01-14")], [from("2027-01-30")]],
  ])("%s", (_, stays, expected) => {
    expect(freePeriods(stays, today)).toEqual(expected);
  });
});

describe("check in", () => {
  it.each([
    ["on the arrival day", stay("2027-01-10", "2027-01-12"), true],
    ["later in the stay", stay("2027-01-08", "2027-01-12"), true],
    ["before the arrival day", stay("2027-01-11", "2027-01-12"), false],
    ["on the check-out day", stay("2027-01-08", "2027-01-10"), false],
    ["already checked in", stay("2027-01-10", "2027-01-12", "checked_in"), false],
    ["a request that is not confirmed", stay("2027-01-10", "2027-01-12", "pending_approval"), false],
    ["cancelled", stay("2027-01-10", "2027-01-12", "cancelled"), false],
  ])("%s", (_, booking, expected) => {
    expect(canCheckIn(booking, today)).toBe(expected);
  });
});

it("counts confirmed guests who leave today, but not those already checked out", () => {
  expect(leavesToday(stay("2027-01-08", today, "confirmed"), today)).toBe(true);
  expect(leavesToday(stay("2027-01-08", today, "checked_in"), today)).toBe(true);
  expect(leavesToday(stay("2027-01-08", today, "checked_out"), today)).toBe(false);
  expect(leavesToday(stay("2027-01-08", "2027-01-11"), today)).toBe(false);
});
