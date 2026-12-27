import type { ServiceContact, ServiceContactWithRelations } from "@/lib/database.types";

/**
 * The same key for one phone number written in different ways, for example
 * "+977 980-1234567" and "9801234567". Must match phone_key() in the database.
 */
export function phoneKey(phone: string | null | undefined): string {
  return (phone ?? "").replace(/\D/g, "").replace(/^(00977|977(?=\d{8}))?0*/, "");
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A saved contact that already uses one of these numbers. An exact copy (same name too) comes first. */
export function findDuplicate<T extends Pick<ServiceContact, "id" | "name" | "phone" | "whatsapp" | "alt_phone">>(
  contacts: T[],
  draft: { id?: string; name: string; numbers: string[] },
): { contact: T; exact: boolean } | null {
  // Fewer than 7 digits is a number that is still being typed.
  const keys = new Set(draft.numbers.map(phoneKey).filter((key) => key.length >= 7));
  const mainKey = phoneKey(draft.numbers[0]);
  const matches = contacts.filter(
    (c) => c.id !== draft.id && [c.phone, c.whatsapp, c.alt_phone].some((phone) => keys.has(phoneKey(phone))),
  );
  const exact = matches.find((c) => sameName(c.name, draft.name) && phoneKey(c.phone) === mainKey);
  if (exact) return { contact: exact, exact: true };
  return matches.length > 0 ? { contact: matches[0], exact: false } : null;
}

/** Every word must be somewhere in the contact. Digits also match a phone number written with spaces or dashes. */
export function matchesSearch(contact: ServiceContactWithRelations, query: string): boolean {
  const text = [contact.name, contact.company, contact.category?.name, contact.description, contact.address]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  const phones = [contact.phone, contact.whatsapp, contact.alt_phone];
  const q = query.trim().toLowerCase();
  if (/^[\d+() -]+$/.test(q)) {
    const digits = q.replace(/\D/g, "");
    const key = phoneKey(q);
    if (digits && phones.some((p) => p?.replace(/\D/g, "").includes(digits) || (key.length >= 3 && phoneKey(p).includes(key)))) return true;
  }
  return q.split(/\s+/).every((word) => text.includes(word));
}

export const ALL_CONTACTS = "all";
export const INACTIVE_CONTACTS = "inactive";

/**
 * The contacts to show, from A to Z. Inactive contacts are hidden until someone
 * asks for them, but a search finds them, so nobody adds the same person again.
 */
export function visibleContacts(contacts: ServiceContactWithRelations[], filter: string, query: string) {
  const searching = query.trim() !== "";
  return contacts
    .filter((c) => {
      if (filter === INACTIVE_CONTACTS) return !c.is_active;
      return (filter === ALL_CONTACTS || c.category_id === filter) && (c.is_active || searching);
    })
    .filter((c) => !searching || matchesSearch(c, query))
    .sort((a, b) => a.name.trim().localeCompare(b.name.trim(), undefined, { sensitivity: "base", numeric: true }));
}
