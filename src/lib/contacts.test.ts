import { describe, expect, it } from "vitest";
import { ALL_CONTACTS, findDuplicate, INACTIVE_CONTACTS, matchesSearch, phoneKey, visibleContacts } from "@/lib/contacts";
import { contactFormSchema, contactWorkFormSchema } from "@/lib/schemas";
import type { ServiceContactWithRelations } from "@/lib/database.types";

const contact = (id: string, name: string, more: Partial<ServiceContactWithRelations> = {}): ServiceContactWithRelations => ({
  id,
  name,
  category_id: "plumber",
  phone: "9801234567",
  whatsapp: null,
  alt_phone: null,
  company: null,
  address: null,
  description: null,
  availability: null,
  notes: null,
  photo_path: null,
  is_active: true,
  created_at: "",
  updated_at: "",
  category: { id: "plumber", name: "Plumber", icon: "plumber", sort_order: 0, created_at: "" },
  last_work_date: null,
  ...more,
});

describe("phone numbers", () => {
  it("gives one number one key, like the database", () => {
    for (const phone of ["9801234567", "+977 980-1234567", "00977 9801234567", "09801234567"]) expect(phoneKey(phone)).toBe("9801234567");
    expect(phoneKey("+977 1 4412345")).toBe(phoneKey("01-4412345"));
    expect(phoneKey("9771234567")).toBe("9771234567");
  });
});

describe("duplicates", () => {
  const saved = [contact("1", "Ram"), contact("2", "Hari", { phone: "9800000000", whatsapp: "+977 9811111111" })];

  it("finds the same number in any phone field", () => {
    expect(findDuplicate(saved, { name: "New", numbers: ["9811111111"] })).toMatchObject({ contact: { id: "2" }, exact: false });
  });
  it("knows an exact copy", () => {
    expect(findDuplicate(saved, { name: " RAM ", numbers: ["+977 9801234567"] })).toMatchObject({ contact: { id: "1" }, exact: true });
  });
  it("ignores the contact being edited and half-typed numbers", () => {
    expect(findDuplicate(saved, { id: "1", name: "Ram", numbers: ["9801234567"] })).toBeNull();
    expect(findDuplicate(saved, { name: "New", numbers: ["980", ""] })).toBeNull();
  });
});

describe("search and filter", () => {
  const ram = contact("1", "Ram Thapa", { phone: "980-123 4567", description: "Water tanks" });
  const old = contact("2", "asha", { is_active: false });
  const wood = contact("3", "Bina", { category_id: "carpenter" });

  it("searches names, phones and services", () => {
    for (const q of ["thapa ram", "plumb", "tanks", "1234567", "+977 9801234567"]) expect(matchesSearch(ram, q)).toBe(true);
    for (const q of ["ram carpenter", "555"]) expect(matchesSearch(ram, q)).toBe(false);
  });
  it("sorts A to Z and hides inactive contacts until they are searched or chosen", () => {
    const names = (filter: string, q = "") => visibleContacts([ram, old, wood], filter, q).map((c) => c.name);
    expect(names(ALL_CONTACTS)).toEqual(["Bina", "Ram Thapa"]);
    expect(names(ALL_CONTACTS, "a")).toEqual(["asha", "Bina", "Ram Thapa"]);
    expect(names(INACTIVE_CONTACTS)).toEqual(["asha"]);
    expect(names("carpenter")).toEqual(["Bina"]);
  });
});

describe("form checks", () => {
  const values = { name: "Ram", category_id: "c", phone: "9801234567", whatsapp: "", alt_phone: "", company: "", address: "", description: "", availability: "", notes: "", is_active: true };
  it("needs a real phone number, and lets the other numbers stay empty", () => {
    expect(contactFormSchema.safeParse(values).success).toBe(true);
    for (const phone of ["", "12345", "-------", "call me now"]) expect(contactFormSchema.safeParse({ ...values, phone }).success).toBe(false);
    expect(contactFormSchema.safeParse({ ...values, whatsapp: "abc" }).success).toBe(false);
  });
  it("lets the amount paid stay empty", () => {
    const work = { work_date: "2027-01-01", work_type: "Fixed a tap", amount_paid: "", notes: "" };
    expect(contactWorkFormSchema.safeParse(work).success).toBe(true);
    for (const amount_paid of ["-5", "1.234", "abc"]) expect(contactWorkFormSchema.safeParse({ ...work, amount_paid }).success).toBe(false);
  });
});
