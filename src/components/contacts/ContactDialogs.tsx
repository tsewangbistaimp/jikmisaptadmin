import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RoundButton } from "@/components/ui/detail";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { FieldError, Input, Label, Textarea } from "@/components/ui/input";
import { categoryIcon } from "@/components/contacts/ContactCard";
import { contactWorkFormSchema, type ContactWorkFormValues } from "@/lib/schemas";
import { supabase } from "@/lib/supabase";
import { todayISO } from "@/lib/utils";
import type { ContactCategory, ServiceContactWithRelations, ServiceContactWork } from "@/lib/database.types";

/** Write down a job that was done. All staff can add one, only admins can change one. */
export function WorkDialog({
  contact,
  work,
  onClose,
  onSaved,
}: {
  contact: ServiceContactWithRelations;
  /** Null for a new record. */
  work: ServiceContactWork | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ContactWorkFormValues>({
    resolver: zodResolver(contactWorkFormSchema),
    defaultValues: {
      work_date: work?.work_date ?? todayISO(),
      work_type: work?.work_type ?? "",
      amount_paid: work?.amount_paid == null ? "" : String(work.amount_paid),
      notes: work?.notes ?? "",
    },
  });

  const save = async (values: ContactWorkFormValues) => {
    const row = {
      work_date: values.work_date,
      work_type: values.work_type,
      amount_paid: values.amount_paid === "" ? null : Number(values.amount_paid),
      notes: values.notes || null,
    };
    const { data, error } = work
      ? await supabase.from("service_contact_work").update(row).eq("id", work.id).select("id")
      : await supabase.from("service_contact_work").insert({ ...row, contact_id: contact.id }).select("id");
    if (error?.code === "23503") return toast.error("This contact was deleted");
    if (error || !data?.length) return toast.error(error?.message ?? "Nothing was saved. The record was deleted, or you are not an admin.");
    toast.success(work ? "Work record updated" : "Work record added");
    onSaved();
  };

  return (
    <Dialog open onClose={onClose} title={work ? "Edit work record" : "Add work record"} description={contact.name}>
      <form onSubmit={handleSubmit(save)} className="space-y-4">
        <div>
          <Label htmlFor="work-type">What work was done?</Label>
          <Input id="work-type" {...register("work_type")} maxLength={200} placeholder="e.g. Fixed the tap in Room 101" error={errors.work_type?.message} />
          <FieldError message={errors.work_type?.message} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0">
            <Label htmlFor="work-date">Date</Label>
            <Input id="work-date" type="date" {...register("work_date")} error={errors.work_date?.message} />
            <FieldError message={errors.work_date?.message} />
          </div>
          <div className="min-w-0">
            <Label htmlFor="work-amount">Amount paid (NPR)</Label>
            <Input id="work-amount" inputMode="decimal" {...register("amount_paid")} placeholder="Optional" error={errors.amount_paid?.message} />
            <FieldError message={errors.amount_paid?.message} />
          </div>
        </div>
        <p className="text-[13px] text-slate-500 dark:text-slate-400">The amount is only a note. It is not added to Expenses.</p>
        <div>
          <Label htmlFor="work-notes">Notes</Label>
          <Textarea id="work-notes" {...register("notes")} rows={2} maxLength={2000} placeholder="Optional" />
          <FieldError message={errors.notes?.message} />
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={isSubmitting}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Add, rename and delete categories. Only for admins. */
export function CategoriesDialog({
  categories,
  contacts,
  onClose,
  onSaved,
}: {
  categories: ContactCategory[];
  contacts: ServiceContactWithRelations[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [newName, setNewName] = React.useState("");
  const [renaming, setRenaming] = React.useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = React.useState<ContactCategory | null>(null);
  const [busy, setBusy] = React.useState(false);

  const run = async (
    request: PromiseLike<{ data: unknown[] | null; error: { code?: string; message: string } | null }>,
    done: string,
  ) => {
    setBusy(true);
    const { data, error } = await request;
    setBusy(false);
    if (error?.code === "23505") return void toast.error("This category already exists");
    if (error?.code === "23503") return void toast.error("This category still has contacts");
    if (error || !data?.length) return void toast.error(error?.message ?? "Nothing was changed. The category was deleted, or you are not an admin.");
    toast.success(done);
    setNewName("");
    setRenaming(null);
    setDeleting(null);
    onSaved();
  };

  const table = () => supabase.from("contact_categories");

  return (
    <>
      <Dialog open onClose={onClose} title="Categories" description="A category with contacts can be renamed, but not deleted.">
        <form
          className="mb-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (newName.trim()) void run(table().insert({ name: newName.trim() }).select("id"), "Category added");
          }}
        >
          <Input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={60} placeholder="New category" aria-label="New category" className="min-w-0 flex-1" />
          <Button type="submit" disabled={busy || !newName.trim()} className="h-14 px-5 md:h-12">
            <Plus className="h-4 w-4" /> Add
          </Button>
        </form>
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {categories.map((c) => {
            const Icon = categoryIcon(c.icon);
            const count = contacts.filter((x) => x.category_id === c.id).length;
            const quiet = "h-11 w-11 bg-transparent hover:bg-slate-100 dark:bg-transparent";
            if (renaming?.id === c.id)
              return (
                <li key={c.id}>
                  <form
                    className="flex items-center gap-1 py-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const name = renaming.name.trim();
                      if (name === c.name) setRenaming(null);
                      else if (name) void run(table().update({ name }).eq("id", c.id).select("id"), "Category renamed");
                    }}
                  >
                    <Input
                      autoFocus
                      value={renaming.name}
                      maxLength={60}
                      aria-label={`New name for ${c.name}`}
                      onChange={(e) => setRenaming({ id: c.id, name: e.target.value })}
                      className="min-w-0 flex-1"
                    />
                    <RoundButton type="submit" label="Save name" icon={Check} disabled={busy} className={quiet} />
                    <RoundButton label="Cancel" icon={X} onClick={() => setRenaming(null)} className={quiet} />
                  </form>
                </li>
              );
            return (
              <li key={c.id} className="flex items-center gap-3 py-1.5">
                <Icon className="h-5 w-5 shrink-0 text-brand-600 dark:text-brand-400" />
                <span className="min-w-0 flex-1 break-words text-[15px] font-semibold text-slate-900 dark:text-slate-100">
                  {c.name}
                  {count > 0 && <span className="font-normal text-slate-500 dark:text-slate-400"> · {count}</span>}
                </span>
                <span className="flex shrink-0">
                  <RoundButton label={`Rename ${c.name}`} icon={Pencil} onClick={() => setRenaming({ id: c.id, name: c.name })} className={quiet} />
                  {count === 0 && <RoundButton label={`Delete ${c.name}`} icon={Trash2} danger onClick={() => setDeleting(c)} className={quiet} />}
                </span>
              </li>
            );
          })}
        </ul>
      </Dialog>
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && void run(table().delete().eq("id", deleting.id).select("id"), "Category deleted")}
        title={`Delete ${deleting?.name ?? "category"}?`}
        description="No contact uses it. You can add it again later."
        confirmLabel="Delete"
        destructive
        loading={busy}
      />
    </>
  );
}
