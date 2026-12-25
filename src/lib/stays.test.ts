import { describe, expect, it } from "vitest";
import { canCheckIn, firstFreeDay, leavesToday, occupiedRoomIds, roomStatusToday } from "@/lib/stays";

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

describe("the first free day", () => {
  it.each([
    ["no bookings", [], today],
    ["only a future booking", [stay("2027-01-20", "2027-01-25")], today],
    ["the guest leaves today", [stay("2027-01-05", "2027-01-10")], today],
    ["free on the check-out day itself", [stay("2027-01-08", "2027-01-12")], "2027-01-12"],
    ["the next guest arrives that day", [stay("2027-01-12", "2027-01-15"), stay("2027-01-08", "2027-01-12")], "2027-01-15"],
    ["a free night between two stays", [stay("2027-01-08", "2027-01-12"), stay("2027-01-13", "2027-01-15")], "2027-01-12"],
  ])("%s", (_, stays, expected) => {
    expect(firstFreeDay(stays, today)).toBe(expected);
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
