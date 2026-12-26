import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Plus, KeyRound, Ban, CheckCircle2, Trash2, ShieldCheck, RefreshCw, ScrollText, Users } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { ChoiceButtons, FilterChips, SectionTiles } from "@/components/ui/choice";
import { RowMenu } from "@/components/ui/row-menu";
import { Dialog, ConfirmDialog } from "@/components/ui/dialog";
import { Input, Label, FieldError } from "@/components/ui/input";
import { EmptyState, PageLoader } from "@/components/ui/misc";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/useAuth";
import { initials, getFunctionErrorMessage, formatDateTime, formatCurrency } from "@/lib/utils";
import { staffFormSchema, type StaffFormValues } from "@/lib/schemas";
import { ACTIVITY_LOG_LABELS, ACTIVITY_LOG_FILTERS, PAYMENT_METHOD_LABELS } from "@/lib/constants";
import type { Profile, AuditLog } from "@/lib/database.types";

export default function UsersSettings() {
  const { profile: currentUser } = useAuth();
  const [staff, setStaff] = React.useState<Profile[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [section, setSection] = React.useState<"staff" | "code" | "activity">("staff");
  const [createOpen, setCreateOpen] = React.useState(false);
  const [resetting, setResetting] = React.useState<Profile | null>(null);
  const [statusTarget, setStatusTarget] = React.useState<Profile | null>(null);
  const [deleting, setDeleting] = React.useState<Profile | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    const { data } = await supabase.from("profiles").select("*").order("created_at", { ascending: false });
    setStaff((data as Profile[]) ?? []);
    setLoading(false);
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-bold text-slate-900 dark:text-slate-100">Settings & Staff</h1>
      </div>

      <SectionTiles
        label="Parts of this page"
        value={section}
        onChange={setSection}
        tiles={[
          { value: "staff", label: "Staff", icon: Users },
          { value: "code", label: "Delete code", icon: ShieldCheck },
          { value: "activity", label: "Activity", icon: ScrollText },
        ]}
      />

      {section === "staff" && (
        <Card>
          <div className="flex items-center justify-between gap-3 p-5 pb-0">
            <div>
              <p className="text-lg tracking-[-0.02em] font-bold text-slate-900 dark:text-slate-100">Staff</p>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {staff.length} {staff.length === 1 ? "person" : "people"}
              </p>
            </div>
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" /> Add staff
            </Button>
          </div>

          <div className="mt-4">
            {loading ? (
              <PageLoader />
            ) : staff.length === 0 ? (
              <EmptyState title="No staff accounts" description="Press Add staff to give someone a login." />
            ) : (
              <>
                <div className="hidden xl:block">
                  <Table>
                    <THead>
                      <TR>
                        <TH>Name</TH>
                        <TH>Username</TH>
                        <TH>Role</TH>
                        <TH>Can log in</TH>
                        <TH></TH>
                      </TR>
                    </THead>
                    <TBody>
                      {staff.map((s) => (
                        <TR key={s.id}>
                          <TD className="font-medium text-slate-900 dark:text-slate-100">
                            <div className="flex items-center gap-2">
                              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700">
                                {initials(s.full_name)}
                              </div>
                              {s.full_name}
                              {s.id === currentUser?.id && <span className="text-xs text-slate-400 dark:text-slate-500">(you)</span>}
                            </div>
                          </TD>
                          <TD>{s.username}</TD>
                          <TD>
                            <Badge tone={s.role === "admin" ? "violet" : "slate"}>{ROLE_LABELS[s.role]}</Badge>
                          </TD>
                          <TD>
                            <Badge tone={s.status === "active" ? "green" : "red"}>{STATUS_LABELS[s.status]}</Badge>
                          </TD>
                          <TD>
                            <StaffActions person={s} isMe={s.id === currentUser?.id} onReset={setResetting} onToggle={setStatusTarget} onDelete={setDeleting} />
                          </TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800 px-4 xl:hidden">
                  {staff.map((s) => (
                    <div key={s.id} className="py-4">
                      <div className="flex items-center gap-3">
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand-50 text-base font-bold text-brand-600 dark:text-brand-400">
                          {initials(s.full_name)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium text-slate-900 dark:text-slate-100">
                            {s.full_name}
                            {s.id === currentUser?.id && <span className="ml-1 text-xs text-slate-400 dark:text-slate-500">(you)</span>}
                          </p>
                          <p className="truncate text-sm text-slate-500 dark:text-slate-400">{s.username}</p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1.5">
                          <Badge tone={s.role === "admin" ? "violet" : "slate"}>{ROLE_LABELS[s.role]}</Badge>
                          {s.status !== "active" && <Badge tone="red">{STATUS_LABELS[s.status]}</Badge>}
                        </div>
                      </div>

                      <div className="mt-3">
                        <StaffActions person={s} isMe={s.id === currentUser?.id} onReset={setResetting} onToggle={setStatusTarget} onDelete={setDeleting} />
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </Card>
      )}

      {section !== "staff" && <AuthorizationCard staff={staff} show={section} />}

      <CreateStaffDialog open={createOpen} onClose={() => setCreateOpen(false)} onCreated={load} />
      <ResetPasswordDialog profile={resetting} onClose={() => setResetting(null)} />
      <ToggleStatusDialog profile={statusTarget} onClose={() => setStatusTarget(null)} onDone={load} />
      <DeleteStaffDialog profile={deleting} onClose={() => setDeleting(null)} onDone={load} />
    </div>
  );
}

const ROLE_LABELS: Record<Profile["role"], string> = { admin: "Admin", receptionist: "Reception" };
const STATUS_LABELS: Record<Profile["status"], string> = { active: "Yes", disabled: "Cannot log in" };

function StaffActions({
  person,
  isMe,
  onReset,
  onToggle,
  onDelete,
}: {
  person: Profile;
  isMe: boolean;
  onReset: (p: Profile) => void;
  onToggle: (p: Profile) => void;
  onDelete: (p: Profile) => void;
}) {
  const active = person.status === "active";
  return (
    <div className="flex shrink-0 items-center justify-end gap-1">
      <Button size="sm" variant="outline" onClick={() => onReset(person)}>
        <KeyRound className="h-4 w-4" /> New password
      </Button>
      {/* Nobody can block or delete their own login. */}
      {!isMe && (
        <RowMenu
          items={[
            { label: active ? "Stop login" : "Allow login", icon: active ? Ban : CheckCircle2, onClick: () => onToggle(person) },
            { label: "Delete", icon: Trash2, onClick: () => onDelete(person), destructive: true },
          ]}
        />
      )}
    </div>
  );
}

function AuthorizationCard({ staff, show }: { staff: Profile[]; show: "code" | "activity" }) {
  const nameById = React.useMemo(() => {
    const map = new Map<string, string>();
    staff.forEach((s) => map.set(s.id, s.full_name));
    return map;
  }, [staff]);

  const [code, setCode] = React.useState<string | null>(null);
  const [expiresAt, setExpiresAt] = React.useState<number | null>(null);
  const [secondsLeft, setSecondsLeft] = React.useState(0);
  const [generating, setGenerating] = React.useState(false);
  const [logs, setLogs] = React.useState<AuditLog[]>([]);
  const [logsLoading, setLogsLoading] = React.useState(true);
  const [shown, setShown] = React.useState(20);
  const [logFilter, setLogFilter] = React.useState("all");

  const loadLogs = React.useCallback(async () => {
    setLogsLoading(true);
    // 200 is a generous cap for a small apartment's activity feed — bump
    // this (or add server-side paging) if the property's daily transaction
    // volume ever makes that limit feel short.
    const { data } = await supabase.from("audit_logs").select("*").order("created_at", { ascending: false }).limit(200);
    setLogs((data as AuditLog[]) ?? []);
    setLogsLoading(false);
  }, []);

  const filteredLogs = React.useMemo(() => {
    if (logFilter === "all") return logs;
    const group = ACTIVITY_LOG_FILTERS.find((g) => g.value === logFilter);
    if (!group) return logs;
    return logs.filter((l) => group.actions.includes(l.action));
  }, [logs, logFilter]);

  React.useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  React.useEffect(() => {
    if (!expiresAt) return;
    const tick = () => setSecondsLeft(Math.max(0, Math.round((expiresAt - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [expiresAt]);

  const generate = async () => {
    setGenerating(true);
    const { data, error } = await supabase.rpc("generate_auth_code");
    setGenerating(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    const row = Array.isArray(data) ? data[0] : data;
    if (!row?.code) {
      toast.error("Could not generate a code");
      return;
    }
    setCode(row.code);
    setExpiresAt(new Date(row.expires_at).getTime());
    toast.success("New code ready");
    loadLogs();
  };

  const mm = String(Math.floor(secondsLeft / 60)).padStart(1, "0");
  const ss = String(secondsLeft % 60).padStart(2, "0");
  const expired = expiresAt !== null && secondsLeft <= 0;

  if (show === "code") {
    return (
      <Card className="space-y-4 p-5">
        <div>
          <h2 className="text-lg font-bold tracking-[-0.02em] text-slate-900 dark:text-slate-100">Code to delete a booking</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">Reception needs this code from you to delete a booking. It works once, for a short time.</p>
        </div>
        {code && (
          <div className="flex items-center justify-between gap-3 rounded-2xl bg-slate-100 px-4 py-4 dark:bg-slate-800">
            <p className="text-3xl font-bold tracking-[0.25em] text-slate-900 dark:text-slate-100">{code}</p>
            <Badge tone={expired ? "red" : "green"}>{expired ? "Too old" : `${mm}:${ss} left`}</Badge>
          </div>
        )}
        <Button className="w-full sm:w-auto" onClick={generate} loading={generating}>
          <RefreshCw className="h-5 w-5" /> {code ? "Make a new code" : "Make a code"}
        </Button>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <FilterChips label="What to show" options={ACTIVITY_LOG_FILTERS} value={logFilter} onChange={setLogFilter} />
      <Card className="px-5 py-2">
        {logsLoading ? (
          <p className="py-3 text-sm text-slate-500 dark:text-slate-400">Loading…</p>
        ) : filteredLogs.length === 0 ? (
          <p className="py-3 text-sm text-slate-500 dark:text-slate-400">Nothing here yet.</p>
        ) : (
          <>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredLogs.slice(0, shown).map((l) => {
                const detail = describeLogDetails(l);
                const by = l.performed_by && nameById.get(l.performed_by);
                const who =
                  l.action === "delete_booking"
                    ? `by ${by ?? "Unknown"}, allowed by ${(l.admin_id && nameById.get(l.admin_id)) ?? "Unknown"}`
                    : l.action === "login"
                      ? null
                      : `by ${by ?? "System"}`;
                return (
                  <li key={l.id} className="py-3">
                    <p className="text-[15px] font-medium text-slate-900 dark:text-slate-100">{ACTIVITY_LOG_LABELS[l.action] ?? l.action}</p>
                    {detail && <p className="break-words text-sm text-slate-700 dark:text-slate-300">{detail}</p>}
                    <p className="text-[13px] text-slate-500 dark:text-slate-400">{[formatDateTime(l.created_at), who].filter(Boolean).join(" · ")}</p>
                  </li>
                );
              })}
            </ul>
            {filteredLogs.length > shown && (
              <Button variant="outline" className="my-3 w-full" onClick={() => setShown((n) => n + 20)}>
                Show more
              </Button>
            )}
          </>
        )}
      </Card>
    </div>
  );
}

/** Renders a short, action-specific detail string from audit_logs.details
 *  (a loosely-typed jsonb blob whose shape depends on which trigger wrote
 *  it — see 20260801050000_audit_log_triggers.sql). */
function describeLogDetails(l: AuditLog): string {
  const d = l.details ?? {};
  switch (l.action) {
    case "delete_booking":
    case "booking_insert":
    case "booking_update":
      return typeof d.booking_number === "string" ? `Booking ${d.booking_number}` : "";
    case "payment":
    case "refund": {
      const amount = typeof d.amount === "number" ? formatCurrency(d.amount) : "";
      const method = typeof d.payment_method === "string" ? (PAYMENT_METHOD_LABELS[d.payment_method] ?? d.payment_method) : "";
      return [amount, method].filter(Boolean).join(" via ");
    }
    case "expenses_insert":
    case "expenses_update":
    case "expenses_deleted": {
      const title = typeof d.title === "string" ? `"${d.title}"` : "";
      const amount = typeof d.amount === "number" ? formatCurrency(d.amount) : "";
      return [title, amount].filter(Boolean).join(" · ");
    }
    case "rooms_insert":
    case "rooms_update":
    case "rooms_deleted":
      return typeof d.room_number === "string" ? `Room ${d.room_number}` : "";
    case "guests_insert":
    case "guests_update":
      return typeof d.full_name === "string" ? d.full_name : "";
    case "profiles_insert":
    case "profiles_update":
    case "profiles_deleted":
      return typeof d.full_name === "string" ? d.full_name : "";
    case "login":
      return typeof d.email === "string" ? d.email : "";
    default:
      return "";
  }
}

function CreateStaffDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<StaffFormValues>({
    resolver: zodResolver(staffFormSchema),
    defaultValues: { role: "receptionist" },
  });

  React.useEffect(() => {
    if (open) reset({ full_name: "", username: "", email: "", phone: "", password: "", role: "receptionist" });
  }, [open, reset]);

  const onSubmit = async (values: StaffFormValues) => {
    const { data, error } = await supabase.functions.invoke("admin-create-user", { body: values });
    const fnError = (data as { error?: string } | null)?.error;
    if (error || fnError) {
      toast.error(fnError || (await getFunctionErrorMessage(error, "Could not create account")));
      return;
    }
    toast.success(`Account created for ${values.full_name}`);
    onCreated();
    onClose();
  };

  return (
    <Dialog open={open} onClose={onClose} title="Add staff" className="max-w-sm">
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <div>
          <Label>Full name</Label>
          <Input {...register("full_name")} error={errors.full_name?.message} />
          <FieldError message={errors.full_name?.message} />
        </div>
        <div>
          <Label>Username</Label>
          <Input {...register("username")} placeholder="reception01" error={errors.username?.message} />
          <FieldError message={errors.username?.message} />
        </div>
        <div>
          <Label>Email</Label>
          <Input type="email" {...register("email")} error={errors.email?.message} />
          <FieldError message={errors.email?.message} />
        </div>
        <div>
          <Label>Phone (optional)</Label>
          <Input {...register("phone")} />
        </div>
        <div>
          <Label>Password</Label>
          <Input type="text" {...register("password")} placeholder="At least 8 characters" error={errors.password?.message} />
          <FieldError message={errors.password?.message} />
        </div>
        <ChoiceButtons
          legend="What can they do?"
          options={{ receptionist: "Reception", admin: "Admin (everything)" }}
          value={watch("role")}
          onChange={(v) => setValue("role", v, { shouldDirty: true })}
        />
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={isSubmitting}>
            Add staff
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function ResetPasswordDialog({ profile, onClose }: { profile: Profile | null; onClose: () => void }) {
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (profile) {
      setPassword("");
      setError(null);
    }
  }, [profile]);

  if (!profile) return null;

  const submit = async () => {
    if (password.length < 8) {
      setError("Password must be at least 8 characters");
      return;
    }
    setLoading(true);
    const { data, error } = await supabase.functions.invoke("admin-manage-user", {
      body: { action: "reset_password", user_id: profile.id, password },
    });
    setLoading(false);
    const fnError = (data as { error?: string } | null)?.error;
    if (error || fnError) {
      setError(fnError || (await getFunctionErrorMessage(error, "Could not reset password")));
      return;
    }
    toast.success(`Password reset for ${profile.full_name}`);
    onClose();
  };

  return (
    <Dialog open={!!profile} onClose={onClose} title={`New password for ${profile.full_name}`} className="max-w-sm">
      <div className="space-y-4">
        <div>
          <Label>New password</Label>
          <Input value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" />
          <FieldError message={error ?? undefined} />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={loading}>
            Save password
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function ToggleStatusDialog({ profile, onClose, onDone }: { profile: Profile | null; onClose: () => void; onDone: () => void }) {
  const [loading, setLoading] = React.useState(false);
  if (!profile) return null;
  const nextStatus = profile.status === "active" ? "disabled" : "active";

  const confirm = async () => {
    setLoading(true);
    const { data, error } = await supabase.functions.invoke("admin-manage-user", {
      body: { action: "set_status", user_id: profile.id, status: nextStatus },
    });
    setLoading(false);
    const fnError = (data as { error?: string } | null)?.error;
    if (error || fnError) {
      toast.error(fnError || (await getFunctionErrorMessage(error, "Could not update status")));
      return;
    }
    toast.success(`${profile.full_name} ${nextStatus === "active" ? "can log in again" : "can no longer log in"}`);
    onDone();
    onClose();
  };

  return (
    <ConfirmDialog
      open={!!profile}
      onClose={onClose}
      onConfirm={confirm}
      title={nextStatus === "active" ? `Allow ${profile.full_name} to log in?` : `Stop ${profile.full_name} from logging in?`}
      description={nextStatus === "disabled" ? "They cannot use this site until you allow it again." : "They can use this site again."}
      confirmLabel={nextStatus === "active" ? "Allow login" : "Stop login"}
      destructive={nextStatus === "disabled"}
      loading={loading}
    />
  );
}

function DeleteStaffDialog({ profile, onClose, onDone }: { profile: Profile | null; onClose: () => void; onDone: () => void }) {
  const [loading, setLoading] = React.useState(false);
  if (!profile) return null;

  const confirm = async () => {
    setLoading(true);
    const { data, error } = await supabase.functions.invoke("admin-manage-user", {
      body: { action: "delete", user_id: profile.id },
    });
    setLoading(false);
    const fnError = (data as { error?: string } | null)?.error;
    if (error || fnError) {
      toast.error(fnError || (await getFunctionErrorMessage(error, "Could not delete account")));
      return;
    }
    toast.success(`${profile.full_name} removed`);
    onDone();
    onClose();
  };

  return (
    <ConfirmDialog
      open={!!profile}
      onClose={onClose}
      onConfirm={confirm}
      title={`Delete ${profile.full_name}?`}
      description="This permanently removes their login. This cannot be undone."
      confirmLabel="Delete"
      destructive
      loading={loading}
    />
  );
}
