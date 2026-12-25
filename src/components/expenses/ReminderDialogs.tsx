import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { ListTodo } from "lucide-react";
import { Dialog, ConfirmDialog } from "@/components/ui/dialog";
import { ChoiceButtons } from "@/components/ui/choice";
import { Input, Label, FieldError } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";
import { reminderFormSchema, type ReminderFormValues } from "@/lib/schemas";
import { RECURRENCE_LABELS } from "@/lib/constants";
import type { ExpenseReminder } from "@/lib/database.types";

// ---------------------------------------------------------------------------
// Add / edit an expense reminder (bill-payment todo)
// ---------------------------------------------------------------------------
export function ReminderFormDialog({
  reminder,
  open,
  onClose,
  onSaved,
}: {
  reminder: ExpenseReminder | null;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<ReminderFormValues>({
    resolver: zodResolver(reminderFormSchema),
    defaultValues: { title: "", due_date: "", amount: undefined, priority: "medium", is_recurring: false, recurrence_interval: "monthly" },
  });

  const isRecurring = watch("is_recurring");

  React.useEffect(() => {
    if (!open) return;
    reset(
      reminder
        ? {
            title: reminder.title,
            due_date: reminder.due_date ?? "",
            amount: reminder.amount ?? undefined,
            priority: reminder.priority,
            is_recurring: reminder.is_recurring,
            recurrence_interval: reminder.recurrence_interval ?? "monthly",
          }
        : { title: "", due_date: "", amount: undefined, priority: "medium", is_recurring: false, recurrence_interval: "monthly" }
    );
  }, [open, reminder, reset]);

  const onSubmit = async (values: ReminderFormValues) => {
    const payload = {
      title: values.title,
      due_date: values.due_date || null,
      amount: values.amount ?? null,
      priority: values.priority,
      is_recurring: values.is_recurring ?? false,
      recurrence_interval: values.is_recurring ? values.recurrence_interval ?? "monthly" : null,
    };
    const { error } = reminder
      ? await supabase.from("expense_reminders").update(payload).eq("id", reminder.id)
      : await supabase.from("expense_reminders").insert(payload);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(reminder ? "Bill updated" : "Bill added");
    onSaved();
    onClose();
  };

  return (
    <Dialog open={open} onClose={onClose} title={reminder ? "Edit bill" : "Add a bill to pay"} className="max-w-sm">
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <div>
          <Label>Which bill?</Label>
          <Input {...register("title")} placeholder="e.g. Pay Electricity Bill" error={errors.title?.message} />
          <FieldError message={errors.title?.message} />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <Label>Pay by</Label>
            <Input type="date" {...register("due_date")} />
          </div>
          <div>
            <Label>Amount (optional)</Label>
            <Input type="number" min={0} step="0.01" {...register("amount", { setValueAs: (v) => (v === "" || v == null ? undefined : Number(v)) })} error={errors.amount?.message} />
            <FieldError message={errors.amount?.message} />
          </div>
        </div>
        <ChoiceButtons
          legend="How important?"
          options={{ low: "Not urgent", medium: "Normal", high: "Important" }}
          value={watch("priority")}
          onChange={(v) => setValue("priority", v, { shouldDirty: true })}
        />
        <div>
          <ChoiceButtons
            legend="Does it repeat?"
            options={{ none: "No", ...RECURRENCE_LABELS } as Record<string, string>}
            value={isRecurring ? watch("recurrence_interval") : "none"}
            onChange={(v) => {
              setValue("is_recurring", v !== "none", { shouldDirty: true });
              if (v !== "none") setValue("recurrence_interval", v as ReminderFormValues["recurrence_interval"], { shouldDirty: true });
            }}
          />
          {isRecurring && <p className="mt-2 text-[13px] text-slate-500 dark:text-slate-400">When you mark it as done, the next one is added for you.</p>}
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={isSubmitting}>
            <ListTodo className="h-4 w-4" /> {reminder ? "Save Changes" : "Add bill"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Delete confirmation
// ---------------------------------------------------------------------------
export function DeleteReminderDialog({
  reminder,
  onClose,
  onDeleted,
}: {
  reminder: ExpenseReminder | null;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [loading, setLoading] = React.useState(false);

  if (!reminder) return null;

  const confirmDelete = async () => {
    setLoading(true);
    const { error } = await supabase.from("expense_reminders").delete().eq("id", reminder.id);
    setLoading(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Bill deleted");
    onDeleted();
    onClose();
  };

  return (
    <ConfirmDialog
      open={!!reminder}
      onClose={onClose}
      onConfirm={confirmDelete}
      title={`Delete "${reminder.title}"?`}
      description="This cannot be undone."
      confirmLabel="Delete"
      destructive
      loading={loading}
    />
  );
}
