import * as React from "react";
import { toast } from "sonner";
import { Plus, Pencil, Trash2, Bot } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Dialog, ConfirmDialog } from "@/components/ui/dialog";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { EmptyState, PageLoader } from "@/components/ui/misc";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/useAuth";
import { formatDateTime } from "@/lib/utils";

// Service requests (AI assistant, Step 11). Staff add, assign and update
// guest requests (cleaning, towels, repairs, taxi...); only admin deletes.
// The database fills in "added by", "assigned" and the completed time.
// In Step 12 the AI will add requests too (shown with a robot icon).

type Status = "new" | "assigned" | "in_progress" | "pending" | "completed" | "cancelled" | "escalated";
type Priority = "low" | "normal" | "urgent";
type Category = "cleaning" | "towels_linen" | "maintenance" | "taxi" | "food" | "laundry" | "other";

interface RequestRow {
  id: string;
  request_no: number;
  category: Category;
  title: string;
  details: string | null;
  room_id: string | null;
  booking_id: string | null;
  priority: Priority;
  status: Status;
  assigned_to: string | null;
  staff_notes: string | null;
  source: "staff" | "ai";
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  rooms: { room_number: string } | null;
  bookings: { booking_number: string; guests: { full_name: string } | null } | null;
  assignee: { full_name: string } | null;
}

interface Option {
  id: string;
  label: string;
}

const STATUS: Record<Status, { label: string; tone: "slate" | "blue" | "amber" | "green" | "red" | "violet" }> = {
  new: { label: "New", tone: "blue" },
  assigned: { label: "Assigned", tone: "violet" },
  in_progress: { label: "In progress", tone: "amber" },
  pending: { label: "Pending", tone: "slate" },
  completed: { label: "Completed", tone: "green" },
  cancelled: { label: "Cancelled", tone: "slate" },
  escalated: { label: "Escalated", tone: "red" },
};

const CATEGORY: Record<Category, string> = {
  cleaning: "Cleaning",
  towels_linen: "Towels / linen",
  maintenance: "Repair",
  taxi: "Taxi",
  food: "Food",
  laundry: "Laundry",
  other: "Other",
};

const PRIORITY: Record<Priority, { label: string; tone: "slate" | "blue" | "red" }> = {
  low: { label: "Low", tone: "slate" },
  normal: { label: "Normal", tone: "blue" },
  urgent: { label: "Urgent", tone: "red" },
};

const OPEN: Status[] = ["new", "assigned", "in_progress", "pending", "escalated"];

const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

export default function ServiceRequests() {
  const { isAdmin } = useAuth();
  const [rows, setRows] = React.useState<RequestRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [filter, setFilter] = React.useState<"open" | "all" | Status>("open");
  const [rooms, setRooms] = React.useState<Option[]>([]);
  const [bookings, setBookings] = React.useState<(Option & { room_id: string | null })[]>([]);
  const [staff, setStaff] = React.useState<Option[]>([]);
  const [editing, setEditing] = React.useState<RequestRow | "new" | null>(null);
  const [deleting, setDeleting] = React.useState<RequestRow | null>(null);
  const [deletingBusy, setDeletingBusy] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    let q = supabase
      .from("service_requests")
      .select(
        "*, rooms(room_number), bookings(booking_number, guests(full_name)), assignee:profiles!service_requests_assigned_to_fkey(full_name)",
      )
      .order("created_at", { ascending: false })
      .limit(200);
    if (filter === "open") q = q.in("status", OPEN);
    else if (filter !== "all") q = q.eq("status", filter);
    const { data, error } = await q;
    if (error) toast.error(error.message);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const list = ((data ?? []) as any[]).map((r) => ({
      ...r,
      rooms: one(r.rooms),
      bookings: r.bookings ? { ...one(r.bookings), guests: one(one(r.bookings)?.guests ?? null) } : null,
      assignee: one(r.assignee),
    })) as RequestRow[];
    setRows(list);
    setLoading(false);
  }, [filter]);

  React.useEffect(() => {
    load();
  }, [load]);

  // Pick lists: rooms, current bookings (confirmed / checked in) and active staff.
  React.useEffect(() => {
    (async () => {
      const [r, b, s] = await Promise.all([
        supabase.from("rooms").select("id, room_number").order("room_number"),
        supabase
          .from("bookings")
          .select("id, booking_number, room_id, guests(full_name)")
          .in("booking_status", ["confirmed", "checked_in"])
          .order("check_in"),
        supabase.from("profiles").select("id, full_name").eq("status", "active").order("full_name"),
      ]);
      setRooms((r.data ?? []).map((x) => ({ id: x.id, label: `Room ${x.room_number}` })));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      setBookings(((b.data ?? []) as any[]).map((x) => ({
        id: x.id,
        room_id: x.room_id,
        label: `${x.booking_number}${one(x.guests)?.full_name ? ` · ${one(x.guests)?.full_name}` : ""}`,
      })));
      setStaff((s.data ?? []).map((x) => ({ id: x.id, label: x.full_name })));
    })();
  }, []);

  const setStatus = async (r: RequestRow, status: Status) => {
    const { error } = await supabase.from("service_requests").update({ status }).eq("id", r.id);
    if (error) return toast.error(error.message);
    load();
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setDeletingBusy(true);
    const { error } = await supabase.from("service_requests").delete().eq("id", deleting.id);
    setDeletingBusy(false);
    if (error) return toast.error(error.message);
    setDeleting(null);
    toast.success("Request deleted");
    load();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-semibold text-slate-900 dark:text-slate-100">Service Requests</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Guest requests like cleaning, towels, repairs or a taxi. Assign a staff member and update the status as it
            moves along.{!isAdmin && " Only admin can delete requests."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} aria-label="Show">
            <option value="open">Open requests</option>
            <option value="all">All requests</option>
            {(Object.keys(STATUS) as Status[]).map((s) => (
              <option key={s} value={s}>{STATUS[s].label}</option>
            ))}
          </Select>
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" /> Add request
          </Button>
        </div>
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <PageLoader />
        ) : rows.length === 0 ? (
          <EmptyState title="No requests here" description="Add a request when a guest asks for something." />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>#</TH>
                <TH>Request</TH>
                <TH>Room / booking</TH>
                <TH>Priority</TH>
                <TH>Status</TH>
                <TH>Assigned to</TH>
                <TH>Added</TH>
                <TH className="text-right">Actions</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.id}>
                  <TD className="whitespace-nowrap text-slate-500 dark:text-slate-400">SR-{r.request_no}</TD>
                  <TD>
                    <p className="flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
                      {r.source === "ai" && <Bot className="h-3.5 w-3.5 text-violet-500 dark:text-violet-400" aria-label="Added by the AI" />}
                      {r.title}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {CATEGORY[r.category]}
                      {r.details ? ` · ${r.details}` : ""}
                    </p>
                  </TD>
                  <TD className="text-sm">
                    {r.rooms ? `Room ${r.rooms.room_number}` : "—"}
                    {r.bookings && (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {r.bookings.booking_number}
                        {r.bookings.guests?.full_name ? ` · ${r.bookings.guests.full_name}` : ""}
                      </p>
                    )}
                  </TD>
                  <TD>
                    <Badge tone={PRIORITY[r.priority].tone}>{PRIORITY[r.priority].label}</Badge>
                  </TD>
                  <TD>
                    <Select
                      value={r.status}
                      onChange={(e) => setStatus(r, e.target.value as Status)}
                      aria-label="Status"
                      className="h-11 min-w-40"
                    >
                      {(Object.keys(STATUS) as Status[]).map((s) => (
                        <option key={s} value={s}>{STATUS[s].label}</option>
                      ))}
                    </Select>
                  </TD>
                  <TD className="text-sm">{r.assignee?.full_name ?? "—"}</TD>
                  <TD className="whitespace-nowrap text-xs text-slate-500 dark:text-slate-400">{formatDateTime(r.created_at)}</TD>
                  <TD>
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="outline" onClick={() => setEditing(r)} aria-label="Edit">
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      {isAdmin && (
                        <Button size="sm" variant="outline" onClick={() => setDeleting(r)} aria-label="Delete">
                          <Trash2 className="h-3.5 w-3.5 text-red-500 dark:text-red-400" />
                        </Button>
                      )}
                    </div>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      {editing && (
        <RequestForm
          request={editing === "new" ? null : editing}
          rooms={rooms}
          bookings={bookings}
          staff={staff}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}

      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={confirmDelete}
        title="Delete this request?"
        description={deleting ? `SR-${deleting.request_no} "${deleting.title}" will be deleted. This can't be undone.` : ""}
        confirmLabel="Delete"
        destructive
        loading={deletingBusy}
      />
    </div>
  );
}

function RequestForm({
  request,
  rooms,
  bookings,
  staff,
  onClose,
  onSaved,
}: {
  request: RequestRow | null;
  rooms: Option[];
  bookings: (Option & { room_id: string | null })[];
  staff: Option[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [title, setTitle] = React.useState(request?.title ?? "");
  const [category, setCategory] = React.useState<Category>(request?.category ?? "cleaning");
  const [details, setDetails] = React.useState(request?.details ?? "");
  const [roomId, setRoomId] = React.useState(request?.room_id ?? "");
  const [bookingId, setBookingId] = React.useState(request?.booking_id ?? "");
  const [priority, setPriority] = React.useState<Priority>(request?.priority ?? "normal");
  const [status, setStatus] = React.useState<Status>(request?.status ?? "new");
  const [assignedTo, setAssignedTo] = React.useState(request?.assigned_to ?? "");
  const [notes, setNotes] = React.useState(request?.staff_notes ?? "");
  const [saving, setSaving] = React.useState(false);

  // An old booking (no longer confirmed / checked in) still shows on its own request.
  const bookingOptions = React.useMemo(() => {
    if (!request?.booking_id || bookings.some((b) => b.id === request.booking_id)) return bookings;
    return [{ id: request.booking_id, room_id: request.room_id, label: request.bookings?.booking_number ?? "Earlier booking" }, ...bookings];
  }, [bookings, request]);

  const pickBooking = (id: string) => {
    setBookingId(id);
    const b = bookings.find((x) => x.id === id);
    if (b?.room_id && !roomId) setRoomId(b.room_id);
  };

  const save = async () => {
    if (!title.trim()) return toast.error("Please write what the guest needs");
    setSaving(true);
    const row = {
      title: title.trim(),
      category,
      details: details.trim() || null,
      room_id: roomId || null,
      booking_id: bookingId || null,
      priority,
      status,
      assigned_to: assignedTo || null,
      staff_notes: notes.trim() || null,
    };
    const { error } = request
      ? await supabase.from("service_requests").update(row).eq("id", request.id)
      : await supabase.from("service_requests").insert(row);
    setSaving(false);
    if (error) return toast.error(error.message);
    toast.success(request ? "Request updated" : "Request added");
    onSaved();
  };

  return (
    <Dialog open onClose={onClose} title={request ? `Edit SR-${request.request_no}` : "Add request"} className="max-w-lg">
      <div className="space-y-4">
        <div>
          <Label>What does the guest need?</Label>
          <Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Two extra towels" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>Type</Label>
            <Select value={category} onChange={(e) => setCategory(e.target.value as Category)}>
              {(Object.keys(CATEGORY) as Category[]).map((c) => (
                <option key={c} value={c}>{CATEGORY[c]}</option>
              ))}
            </Select>
          </div>
          <div>
            <Label>Priority</Label>
            <Select value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
              {(Object.keys(PRIORITY) as Priority[]).map((p) => (
                <option key={p} value={p}>{PRIORITY[p].label}</option>
              ))}
            </Select>
          </div>
          <div>
            <Label>Booking (optional)</Label>
            <Select value={bookingId} onChange={(e) => pickBooking(e.target.value)}>
              <option value="">No booking</option>
              {bookingOptions.map((b) => (
                <option key={b.id} value={b.id}>{b.label}</option>
              ))}
            </Select>
          </div>
          <div>
            <Label>Room (optional)</Label>
            <Select value={roomId} onChange={(e) => setRoomId(e.target.value)}>
              <option value="">No room</option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>{r.label}</option>
              ))}
            </Select>
          </div>
          <div>
            <Label>Assigned to</Label>
            <Select value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
              <option value="">Nobody yet</option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </Select>
          </div>
          <div>
            <Label>Status</Label>
            <Select value={status} onChange={(e) => setStatus(e.target.value as Status)}>
              {(Object.keys(STATUS) as Status[]).map((s) => (
                <option key={s} value={s}>{STATUS[s].label}</option>
              ))}
            </Select>
          </div>
        </div>
        <div>
          <Label>Details (optional)</Label>
          <Textarea value={details} maxLength={2000} rows={2} onChange={(e) => setDetails(e.target.value)} placeholder="e.g. Pick-up at 6 am, 2 bags" />
        </div>
        <div>
          <Label>Staff notes (only staff see these)</Label>
          <Textarea value={notes} maxLength={4000} rows={2} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={saving}>Save</Button>
        </div>
      </div>
    </Dialog>
  );
}
