import * as React from "react";
import { toast } from "sonner";
import { Pencil, Plus, Power, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DetailCard, DetailLine, DetailScreen, RoundButton } from "@/components/ui/detail";
import { ConfirmDialog } from "@/components/ui/dialog";
import { LoadError, PageLoader } from "@/components/ui/misc";
import { RowMenu } from "@/components/ui/row-menu";
import { ContactButtons, ContactPicture } from "@/components/contacts/ContactCard";
import { WorkDialog } from "@/components/contacts/ContactDialogs";
import { CONTACT_PHOTOS } from "@/hooks/useServiceContacts";
import { supabase } from "@/lib/supabase";
import { formatDate, formatExact } from "@/lib/utils";
import type { ServiceContactWithRelations, ServiceContactWork } from "@/lib/database.types";

const phoneLink = (phone: string | null) =>
  phone && (
    <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className="underline-offset-4 hover:underline">
      {phone}
    </a>
  );

/** Everything about one contact, with the work they did. */
export function ContactDetails({
  contact: c,
  photo,
  version,
  isAdmin,
  onClose,
  onEdit,
  onChanged,
}: {
  contact: ServiceContactWithRelations;
  photo?: string;
  /** Goes up when something changed, here or elsewhere. */
  version: number;
  isAdmin: boolean;
  onClose: () => void;
  onEdit: () => void;
  onChanged: () => void;
}) {
  const [deleting, setDeleting] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  const setActive = async () => {
    setBusy(true);
    const { data, error } = await supabase.from("service_contacts").update({ is_active: !c.is_active }).eq("id", c.id).select("id");
    setBusy(false);
    if (error || !data?.length) return toast.error(error?.message ?? "Nothing was changed. The contact was deleted, or you are not an admin.");
    toast.success(c.is_active ? `${c.name} is now inactive` : `${c.name} is active again`);
    onChanged();
  };

  const remove = async () => {
    setBusy(true);
    const { data, error } = await supabase.from("service_contacts").delete().eq("id", c.id).select("id");
    setBusy(false);
    if (error || !data?.length) return toast.error(error?.message ?? "Nothing was deleted. It was already deleted, or you are not an admin.");
    // If this fails, only an unused file is left behind.
    if (c.photo_path) void supabase.storage.from(CONTACT_PHOTOS).remove([c.photo_path]);
    toast.success(`${c.name} deleted`);
    onClose();
    onChanged();
  };

  return (
    <>
      <DetailScreen
        open
        onClose={onClose}
        eyebrow={c.category?.name}
        title={c.name}
        actions={
          isAdmin && (
            <>
              <RoundButton label="Edit contact" icon={Pencil} onClick={onEdit} />
              <RoundButton label="Delete contact" icon={Trash2} danger onClick={() => setDeleting(true)} />
            </>
          )
        }
      >
        <div className="space-y-4">
          <DetailCard>
            <div className="flex items-center gap-4">
              <ContactPicture contact={c} photo={photo} large />
              <div className="min-w-0 flex-1">
                <p className="break-words text-lg font-bold leading-tight tracking-[-0.02em] text-slate-900 dark:text-slate-100">{c.name}</p>
                <p className="break-words text-sm text-slate-500 dark:text-slate-400">{c.company || c.category?.name}</p>
              </div>
              <Badge tone={c.is_active ? "green" : "slate"}>{c.is_active ? "Active" : "Inactive"}</Badge>
            </div>
            <ContactButtons contact={c} />
            {c.description && <p className="whitespace-pre-wrap break-words text-[15px] text-slate-700 dark:text-slate-300">{c.description}</p>}
          </DetailCard>

          <DetailCard title="Contact information">
            <div className="space-y-3">
              <DetailLine label="Phone" value={phoneLink(c.phone)} />
              <DetailLine label="WhatsApp" value={c.whatsapp} />
              <DetailLine label="Second phone" value={phoneLink(c.alt_phone)} />
              <DetailLine label="Address" value={c.address} />
              <DetailLine label="Working hours" value={c.availability} />
              <DetailLine label="Last work" value={c.last_work_date && formatDate(c.last_work_date)} />
            </div>
            {c.notes && (
              <div>
                <p className="text-[15px] text-slate-500 dark:text-slate-400">Notes</p>
                <p className="whitespace-pre-wrap break-words text-[15px] text-slate-900 dark:text-slate-100">{c.notes}</p>
              </div>
            )}
            {isAdmin && (
              <Button variant="outline" size="sm" className="w-full" loading={busy && !deleting} onClick={setActive}>
                {!(busy && !deleting) && <Power className="h-4 w-4" />} {c.is_active ? "Make inactive" : "Make active"}
              </Button>
            )}
          </DetailCard>

          <WorkHistory contact={c} version={version} isAdmin={isAdmin} onChanged={onChanged} />
        </div>
      </DetailScreen>

      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        onConfirm={remove}
        title={`Delete ${c.name}?`}
        description={`The contact and its work history will be deleted. This can't be undone.${c.is_active ? " To keep the history, make the contact inactive instead." : ""}`}
        confirmLabel="Delete"
        destructive
        loading={busy}
      />
    </>
  );
}

function WorkHistory({
  contact,
  version,
  isAdmin,
  onChanged,
}: {
  contact: ServiceContactWithRelations;
  version: number;
  isAdmin: boolean;
  onChanged: () => void;
}) {
  const [rows, setRows] = React.useState<ServiceContactWork[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  const [editing, setEditing] = React.useState<ServiceContactWork | "new" | null>(null);
  const [deleting, setDeleting] = React.useState<ServiceContactWork | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    let stale = false;
    supabase
      .from("service_contact_work")
      .select("*, recorder:profiles!service_contact_work_recorded_by_fkey(full_name)")
      .eq("contact_id", contact.id)
      .order("work_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(200)
      .then(({ data, error }) => {
        if (stale) return;
        setFailed(!!error);
        if (!error) setRows(data as ServiceContactWork[]);
      });
    return () => {
      stale = true;
    };
  }, [contact.id, version, attempt]);

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    const { data, error } = await supabase.from("service_contact_work").delete().eq("id", deleting.id).select("id");
    setBusy(false);
    if (error || !data?.length) return toast.error(error?.message ?? "Nothing was deleted. It was already deleted, or you are not an admin.");
    toast.success("Work record deleted");
    setDeleting(null);
    onChanged();
  };

  return (
    <DetailCard
      title="Work history"
      trailing={
        <Button size="sm" variant="soft" onClick={() => setEditing("new")}>
          <Plus className="h-4 w-4" /> Add
        </Button>
      }
    >
      {rows === null ? (
        failed ? (
          <LoadError message="Couldn't load the work history" onRetry={() => setAttempt((n) => n + 1)} />
        ) : (
          <PageLoader rows={2} />
        )
      ) : rows.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">No work recorded yet.</p>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.map((w) => (
            <li key={w.id} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1">
                <p className="break-words text-[15px] font-bold text-slate-900 dark:text-slate-100">{w.work_type}</p>
                <p className="text-[13px] text-slate-500 dark:text-slate-400">
                  {formatDate(w.work_date)} · by {w.recorder?.full_name ?? "deleted staff"}
                </p>
                {w.notes && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-700 dark:text-slate-300">{w.notes}</p>}
              </div>
              {w.amount_paid != null && <p className="shrink-0 text-[15px] font-bold text-slate-900 dark:text-slate-100">{formatExact(w.amount_paid)}</p>}
              {isAdmin && (
                <span className="-my-2 shrink-0">
                  <RowMenu
                    items={[
                      { label: "Edit", icon: Pencil, onClick: () => setEditing(w) },
                      { label: "Delete", icon: Trash2, onClick: () => setDeleting(w), destructive: true },
                    ]}
                  />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <WorkDialog
          contact={contact}
          work={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            onChanged();
          }}
        />
      )}
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={remove}
        title="Delete this work record?"
        description={deleting ? `"${deleting.work_type}" will be deleted. This can't be undone.` : ""}
        confirmLabel="Delete"
        destructive
        loading={busy}
      />
    </DetailCard>
  );
}
