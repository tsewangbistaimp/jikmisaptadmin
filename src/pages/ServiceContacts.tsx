import * as React from "react";
import { BookUser, Plus, SearchX, Tags } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FilterChips } from "@/components/ui/choice";
import { SearchField } from "@/components/ui/input";
import { EmptyState, LoadError, PageLoader } from "@/components/ui/misc";
import { ContactCard } from "@/components/contacts/ContactCard";
import { ContactDetails } from "@/components/contacts/ContactDetails";
import { CategoriesDialog } from "@/components/contacts/ContactDialogs";
import { ContactForm } from "@/components/contacts/ContactForm";
import { usePageSearch } from "@/components/layout/page-search";
import { useAuth } from "@/hooks/useAuth";
import { useServiceContacts } from "@/hooks/useServiceContacts";
import { ALL_CONTACTS, INACTIVE_CONTACTS, visibleContacts } from "@/lib/contacts";

/** Technicians, workers and suppliers. All staff can look; only admins can change them. */
export default function ServiceContacts() {
  const { isAdmin } = useAuth();
  const { contacts, categories, photos, status, version, reload, retry } = useServiceContacts();
  // The search field is in the red bar on a phone, and on this page on a computer.
  const { query, setQuery } = usePageSearch();
  const [filter, setFilter] = React.useState(ALL_CONTACTS);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [editingId, setEditingId] = React.useState<string | "new" | null>(null);
  const [categoriesOpen, setCategoriesOpen] = React.useState(false);

  React.useEffect(() => () => setQuery(""), [setQuery]);

  // Only categories that have someone in them, so there are few buttons to read.
  const filters = React.useMemo(() => {
    const active = contacts.filter((c) => c.is_active);
    const inactive = contacts.length - active.length;
    return [
      { value: ALL_CONTACTS, label: `All (${active.length})` },
      ...categories.flatMap((cat) => {
        const count = active.filter((c) => c.category_id === cat.id).length;
        return count > 0 ? [{ value: cat.id, label: `${cat.name} (${count})` }] : [];
      }),
      ...(inactive > 0 ? [{ value: INACTIVE_CONTACTS, label: `Inactive (${inactive})` }] : []),
    ];
  }, [contacts, categories]);

  // The last contact of a category may just have been deleted or moved.
  const chosen = filters.some((f) => f.value === filter) ? filter : ALL_CONTACTS;
  const shown = React.useMemo(() => visibleContacts(contacts, chosen, query), [contacts, chosen, query]);
  const open = contacts.find((c) => c.id === openId);
  const editing = editingId === "new" ? null : contacts.find((c) => c.id === editingId);
  const photoOf = (path: string | null | undefined) => (path ? photos[path] : undefined);

  const addButton = (
    <Button size="sm" onClick={() => setEditingId("new")}>
      <Plus className="h-4 w-4" /> Add contact
    </Button>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[28px] font-bold leading-tight tracking-[-0.035em] text-slate-900 md:text-[34px] dark:text-slate-100">
            Maintenance & Service Contacts
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Technicians, workers and suppliers you can call</p>
        </div>
        {isAdmin && status === "ready" && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setCategoriesOpen(true)}>
              <Tags className="h-4 w-4" /> Categories
            </Button>
            {addButton}
          </div>
        )}
      </div>

      <SearchField value={query} onChange={setQuery} placeholder="Name, phone or service" label="Search contacts" className="max-md:hidden" />

      {status === "loading" ? (
        <Card>
          <PageLoader />
        </Card>
      ) : status === "failed" ? (
        <Card>
          <LoadError message="Couldn't load the contacts" onRetry={retry} />
        </Card>
      ) : contacts.length === 0 ? (
        <Card>
          <EmptyState
            icon={<BookUser />}
            title="No contacts yet"
            description={isAdmin ? "Save your plumber, electrician or supplier here, so all staff can find the number." : "An admin can add technicians and suppliers here."}
            action={isAdmin && addButton}
          />
        </Card>
      ) : (
        <>
          <FilterChips label="Show contacts" options={filters} value={chosen} onChange={setFilter} />
          {shown.length === 0 ? (
            <Card>
              <EmptyState
                icon={<SearchX />}
                title="No contacts found"
                description={query.trim() ? "Try another name, phone number or service." : "All contacts are inactive."}
              />
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {shown.map((c) => (
                <ContactCard key={c.id} contact={c} photo={photoOf(c.photo_path)} onOpen={() => setOpenId(c.id)} />
              ))}
            </div>
          )}
        </>
      )}

      {open && (
        <ContactDetails
          key={open.id}
          contact={open}
          photo={photoOf(open.photo_path)}
          version={version}
          isAdmin={isAdmin}
          onClose={() => setOpenId(null)}
          onEdit={() => setEditingId(open.id)}
          onChanged={reload}
        />
      )}
      {isAdmin && (editingId === "new" || editing) && (
        <ContactForm
          key={editingId}
          contact={editing ?? null}
          contacts={contacts}
          categories={categories}
          photo={photoOf(editing?.photo_path)}
          onClose={() => setEditingId(null)}
          onSaved={() => {
            setEditingId(null);
            void reload();
          }}
          onOpenOther={(other) => {
            setEditingId(null);
            setOpenId(other.id);
          }}
        />
      )}
      {categoriesOpen && <CategoriesDialog categories={categories} contacts={contacts} onClose={() => setCategoriesOpen(false)} onSaved={reload} />}
    </div>
  );
}
