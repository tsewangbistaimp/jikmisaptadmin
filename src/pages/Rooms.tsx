import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Plus, Pencil, Trash2, DoorClosed, ImagePlus, Loader2, X, BedDouble, Wallet } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, ConfirmDialog } from "@/components/ui/dialog";
import { Input, Label, Select, FieldError } from "@/components/ui/input";
import { EmptyState, LoadError, PageLoader } from "@/components/ui/misc";
import { RoomCalendar } from "@/components/rooms/RoomCalendar";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/useAuth";
import { formatCurrency, formatDate, todayISO, cn } from "@/lib/utils";
import { LIVE_STATUSES } from "@/lib/money";
import { firstFreeDay, occupiedRoomIds, roomStatusToday } from "@/lib/stays";
import { roomStatusTone } from "@/lib/badge-tones";
import { ROOM_STATUS_LABELS, ADMIN_ROOM_STATUS_OPTIONS } from "@/lib/constants";
import { roomFormSchema, type RoomFormValues } from "@/lib/schemas";
import type { Room } from "@/lib/database.types";

export default function Rooms() {
  const { isAdmin } = useAuth();
  const [searchParams] = useSearchParams();
  const [rooms, setRooms] = React.useState<Room[]>([]);
  const [occupied, setOccupied] = React.useState<Set<string>>(new Set());
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState(false);
  const [editing, setEditing] = React.useState<Room | "new" | null>(null);
  const [deleting, setDeleting] = React.useState<Room | null>(null);
  const [viewing, setViewing] = React.useState<Room | null>(null);
  const [highlightId, setHighlightId] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    const today = todayISO();
    const [roomsRes, staysRes] = await Promise.all([
      supabase.from("rooms").select("*").order("room_number"),
      supabase
        .from("bookings")
        .select("room_id, check_in, check_out, booking_status")
        .in("booking_status", [...LIVE_STATUSES])
        .lte("check_in", today)
        .gt("check_out", today),
    ]);
    // Never show a room as available when we do not know who is staying.
    const failed = !!roomsRes.error || !!staysRes.error;
    setLoadError(failed);
    if (!failed) {
      setRooms(roomsRes.data as Room[]);
      setOccupied(occupiedRoomIds(staysRes.data, today));
    }
    setLoading(false);
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  React.useEffect(() => {
    const h = searchParams.get("highlight");
    if (h) {
      setHighlightId(h);
      const t = setTimeout(() => setHighlightId(null), 2500);
      return () => clearTimeout(t);
    }
  }, [searchParams]);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-semibold text-slate-900 dark:text-slate-100">Rooms</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">{loading || loadError ? "" : `${rooms.length} rooms`}</p>
        </div>
        {isAdmin && (
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" /> Add Room
          </Button>
        )}
      </div>

      {loading ? (
        <PageLoader />
      ) : loadError ? (
        <Card>
          <LoadError message="Couldn't load the rooms." onRetry={load} />
        </Card>
      ) : rooms.length === 0 ? (
        <Card>
          <EmptyState title="No rooms yet" description="Add your first room to start taking bookings." />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {rooms.map((r) => (
            <Card
              key={r.id}
              onClick={() => setViewing(r)}
              className={cn(
                "group cursor-pointer overflow-hidden p-2.5",
                highlightId === r.id && "ring-2 ring-brand-400"
              )}
            >
              <div className="relative h-44 w-full overflow-hidden rounded-2xl">
                {r.image_url ? (
                  <img
                    src={r.image_url}
                    alt={`Room ${r.room_number}`}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-103"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500">
                    <DoorClosed className="h-9 w-9" />
                  </div>
                )}
                <div className="absolute left-2.5 top-2.5 flex flex-wrap gap-1.5">
                  <RoomStatusBadges saved={r.status} occupied={occupied.has(r.id)} />
                </div>
              </div>

              <div className="px-2 pb-2 pt-4">
                <p className="text-[17px] font-bold tracking-[-0.01em] text-slate-900 dark:text-slate-100">Room {r.room_number}</p>
                <p className="flex items-center gap-1.5 text-sm text-slate-500 dark:text-slate-400">
                  <BedDouble className="h-3.5 w-3.5 shrink-0" /> {r.room_type}
                </p>
                <p className="mt-3 flex w-fit items-center gap-1.5 rounded-full bg-slate-100 px-3.5 py-2 text-[15px] font-bold text-slate-900 dark:bg-slate-800 dark:text-slate-100">
                  <Wallet className="h-3.5 w-3.5 shrink-0" /> {formatCurrency(r.price)}{" "}
                  <span className="text-[13px] font-normal text-slate-500 dark:text-slate-400">/ night</span>
                </p>

                {isAdmin && (
                  <div className="mt-4 flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="flex-1"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditing(r);
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" /> Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleting(r);
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-red-500 dark:text-red-400" />
                    </Button>
                  </div>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      <RoomDetailDialog room={viewing} onClose={() => setViewing(null)} />

      <RoomFormDialog
        room={editing === "new" ? null : editing}
        open={editing !== null}
        onClose={() => setEditing(null)}
        onSaved={load}
      />

      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title={`Delete Room ${deleting?.room_number}?`}
        description="This cannot be undone. Existing bookings for this room will keep their history."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!deleting) return;
          const { error } = await supabase.from("rooms").delete().eq("id", deleting.id);
          if (error) toast.error(error.message);
          else {
            toast.success("Room deleted");
            load();
          }
          setDeleting(null);
        }}
      />
    </div>
  );
}

/** Today's status. While a guest is in the room, a saved "Cleaning" or "Maintenance" is shown next to it. */
function RoomStatusBadges({ saved, occupied }: { saved: Room["status"]; occupied: boolean }) {
  const status = roomStatusToday(saved, occupied);
  const also = occupied && (saved === "cleaning" || saved === "maintenance") ? saved : null;
  return (
    <>
      <Badge tone={roomStatusTone(status)}>{ROOM_STATUS_LABELS[status]}</Badge>
      {also && <Badge tone={roomStatusTone(also)}>{ROOM_STATUS_LABELS[also]}</Badge>}
    </>
  );
}

function RoomDetailDialog({ room, onClose }: { room: Room | null; onClose: () => void }) {
  const [bookings, setBookings] = React.useState<{ check_in: string; check_out: string }[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    if (!room) return;
    let stale = false;
    setLoading(true);
    supabase
      .from("bookings")
      .select("check_in, check_out")
      .eq("room_id", room.id)
      .in("booking_status", [...LIVE_STATUSES])
      .order("check_in")
      .then(({ data, error }) => {
        if (stale) return;
        if (error) toast.error("Couldn't load this room's booking calendar: " + error.message);
        setFailed(!!error);
        setBookings((data as { check_in: string; check_out: string }[]) ?? []);
        setLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [room]);

  if (!room) return null;

  const today = todayISO();

  const freeFrom = firstFreeDay(bookings, today);
  const status = roomStatusToday(room.status, freeFrom > today);

  return (
    <Dialog open={!!room} onClose={onClose} title={`Room ${room.room_number}`} description={room.room_type} className="max-w-md">
      <div className="space-y-5">
        <div className="relative h-40 w-full overflow-hidden rounded-xl">
          {room.image_url ? (
            <img src={room.image_url} alt={`Room ${room.room_number}`} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-slate-50 text-slate-300 dark:bg-slate-800 dark:text-slate-700">
              <DoorClosed className="h-10 w-10" />
            </div>
          )}
        </div>

        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs text-slate-400 dark:text-slate-500">Nightly Rate</p>
            <p className="text-lg font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(room.price)}</p>
          </div>
          {!loading && !failed && (
            <div className="flex flex-wrap justify-end gap-1.5">
              <RoomStatusBadges saved={room.status} occupied={status === "occupied"} />
            </div>
          )}
        </div>

        {!loading && !failed && status === "occupied" && (
          <div className="rounded-2xl bg-slate-100 px-4 py-3 dark:bg-slate-800">
            <p className="text-xs text-slate-500 dark:text-slate-400">Available From</p>
            <p className="text-base font-semibold text-slate-900 dark:text-slate-100">{formatDate(freeFrom)}</p>
          </div>
        )}

        <div>
          <p className="mb-2 text-[13px] font-semibold text-slate-400 dark:text-slate-500">Booking Calendar</p>
          {loading ? <PageLoader rows={3} /> : failed ? <EmptyState title="Couldn't load the bookings of this room" description="Close this and try again." /> : <RoomCalendar bookedRanges={bookings} />}
        </div>
      </div>
    </Dialog>
  );
}

function RoomFormDialog({
  room,
  open,
  onClose,
  onSaved,
}: {
  room: Room | null;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<RoomFormValues>({
    resolver: zodResolver(roomFormSchema),
    defaultValues: { room_number: "", room_type: "", price: 0, status: "available" },
  });

  const [imageUrl, setImageUrl] = React.useState<string | null>(null);
  const [uploading, setUploading] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (open) {
      reset(
        room
          ? { room_number: room.room_number, room_type: room.room_type, price: room.price, status: room.status }
          : { room_number: "", room_type: "", price: 0, status: "available" }
      );
      setImageUrl(room?.image_url ?? null);
    }
  }, [open, room, reset]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Please choose an image file");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Image must be smaller than 5MB");
      return;
    }
    setUploading(true);
    const ext = file.name.split(".").pop() || "jpg";
    const path = `${room?.id ?? "new"}-${Date.now()}.${ext}`;
    const { error } = await supabase.storage.from("room-images").upload(path, file, { upsert: true });
    setUploading(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    const { data } = supabase.storage.from("room-images").getPublicUrl(path);
    setImageUrl(data.publicUrl);
  };

  const onSubmit = async (values: RoomFormValues) => {
    const payload = { ...values, image_url: imageUrl };
    const { error } = room
      ? await supabase.from("rooms").update(payload).eq("id", room.id)
      : await supabase.from("rooms").insert(payload);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(room ? "Room updated" : "Room added");
    onSaved();
    onClose();
  };

  return (
    <Dialog open={open} onClose={onClose} title={room ? `Edit Room ${room.room_number}` : "Add Room"} className="max-w-sm">
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <div>
          <Label>Room Photo</Label>
          <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleFileChange} />
          {imageUrl ? (
            <div className="relative h-32 w-full overflow-hidden rounded-xl">
              <img src={imageUrl} alt="Room preview" className="h-full w-full object-cover" />
              <button
                type="button"
                onClick={() => setImageUrl(null)}
                aria-label="Remove photo"
                className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-white/90 text-slate-600 shadow-sm hover:bg-white dark:bg-slate-900/90 dark:text-slate-300 dark:hover:bg-slate-900"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="flex h-32 w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-200 text-slate-400 hover:border-brand-300 hover:text-brand-600 dark:border-slate-700 dark:text-slate-500 dark:hover:border-brand-500 dark:hover:text-brand-400"
            >
              {uploading ? <Loader2 className="h-5 w-5 animate-spin" /> : <ImagePlus className="h-5 w-5" />}
              <span className="text-xs font-medium">{uploading ? "Uploading…" : "Click to upload a photo"}</span>
            </button>
          )}
          {imageUrl && !uploading && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-1.5 text-xs font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400 dark:hover:text-brand-300"
            >
              Replace photo
            </button>
          )}
        </div>
        <div>
          <Label>Room Number</Label>
          <Input {...register("room_number")} error={errors.room_number?.message} />
          <FieldError message={errors.room_number?.message} />
        </div>
        <div>
          <Label>Room Type</Label>
          <Input {...register("room_type")} placeholder="Standard, Deluxe, Suite…" error={errors.room_type?.message} />
          <FieldError message={errors.room_type?.message} />
        </div>
        <div>
          <Label>Price / Night</Label>
          <Input type="number" min={0} {...register("price", { valueAsNumber: true })} error={errors.price?.message} />
          <FieldError message={errors.price?.message} />
        </div>
        <div>
          <Label>Status</Label>
          <Select {...register("status")}>
            {Object.entries(ADMIN_ROOM_STATUS_OPTIONS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
          <p className="mt-1.5 text-xs text-slate-400 dark:text-slate-500">
            "Occupied" isn't listed here — whether a room is booked is always calculated from booking dates.
          </p>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={isSubmitting}>
            {room ? "Save Changes" : "Add Room"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
