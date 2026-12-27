import * as React from "react";
import { supabase } from "@/lib/supabase";
import { fetchAll } from "@/lib/fetch-all";
import type { ContactCategory, ServiceContact, ServiceContactWithRelations } from "@/lib/database.types";

export const CONTACT_PHOTOS = "contact-photos";
/** Photo links work for an hour. New ones are made a little earlier. */
const LINK_SECONDS = 3600;
const LINK_REUSE_MS = 50 * 60_000;
const SETTLE_MS = 200;

type ContactRow = ServiceContact & { work: { work_date: string }[] | null };

/**
 * All service contacts and categories. Loads again when anyone changes one, on
 * the website or in the app, and when staff come back to this tab.
 */
export function useServiceContacts() {
  const [contacts, setContacts] = React.useState<ServiceContactWithRelations[]>([]);
  const [categories, setCategories] = React.useState<ContactCategory[]>([]);
  const [photos, setPhotos] = React.useState<Record<string, string>>({});
  const [status, setStatus] = React.useState<"loading" | "failed" | "ready">("loading");
  /** Goes up with each load, so an open work history loads again too. */
  const [version, setVersion] = React.useState(0);
  const links = React.useRef(new Map<string, { url: string; madeAt: number }>());
  const latest = React.useRef(0);

  const load = React.useCallback(async () => {
    const mine = ++latest.current;
    try {
      const [rows, cats] = await Promise.all([
        fetchAll<ContactRow>((from, to) =>
          supabase
            .from("service_contacts")
            .select("*, work:service_contact_work(work_date)")
            .order("work_date", { referencedTable: "work", ascending: false })
            .limit(1, { referencedTable: "work" })
            .order("name")
            .order("id")
            .range(from, to),
        ),
        supabase.from("contact_categories").select("*").order("sort_order").order("name"),
      ]);
      if (cats.error) throw cats.error;
      if (mine !== latest.current) return;
      const list = cats.data as ContactCategory[];
      const byId = new Map(list.map((c) => [c.id, c]));
      setCategories(list);
      setContacts(
        rows.map(({ work, ...c }) => ({ ...c, category: byId.get(c.category_id) ?? null, last_work_date: work?.[0]?.work_date ?? null })),
      );
      setStatus("ready");
      setVersion((v) => v + 1);

      const paths = rows.flatMap((c) => c.photo_path ?? []);
      const old = paths.filter((p) => Date.now() - (links.current.get(p)?.madeAt ?? 0) > LINK_REUSE_MS);
      if (old.length > 0) {
        const { data } = await supabase.storage.from(CONTACT_PHOTOS).createSignedUrls(old, LINK_SECONDS);
        for (const { path, signedUrl } of data ?? []) if (path && signedUrl) links.current.set(path, { url: signedUrl, madeAt: Date.now() });
      }
      if (mine === latest.current) setPhotos(Object.fromEntries([...links.current].map(([path, { url }]) => [path, url])));
    } catch {
      // A list that is already on the screen stays there.
      if (mine === latest.current) setStatus((s) => (s === "ready" ? s : "failed"));
    }
  }, []);

  React.useEffect(() => {
    void load();
    let timer: number | undefined;
    // One save can cause several events, so wait until they stop.
    const changed = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(load, SETTLE_MS);
    };
    let channel = supabase.channel("service-contacts-live");
    for (const table of ["service_contacts", "contact_categories", "service_contact_work"])
      channel = channel.on("postgres_changes", { event: "*", schema: "public", table }, changed);
    channel.subscribe();
    window.addEventListener("focus", changed);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", changed);
      void supabase.removeChannel(channel);
    };
  }, [load]);

  const retry = React.useCallback(() => {
    setStatus("loading");
    void load();
  }, [load]);

  return { contacts, categories, photos, status, version, reload: load, retry };
}
