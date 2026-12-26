import * as React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { ChevronRight, DoorClosed, ImagePlus, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ChoiceButtons } from "@/components/ui/choice";
import { RowActions } from "@/components/ui/row-menu";
import { DetailCard, DetailColumns, DetailScreen, RoundButton } from "@/components/ui/detail";
import { Dialog, ConfirmDialog } from "@/components/ui/dialog";
import { Input, Label, FieldError } from "@/components/ui/input";
import { EmptyState, LoadError, PageLoader } from "@/components/ui/misc";
import { FreeDates } from "@/components/rooms/FreeDates";
import { RoomCalendar } from "@/components/rooms/RoomCalendar";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/useAuth";
import { formatCurrency, formatDate, todayISO, cn } from "@/lib/utils";
import { fetchAll } from "@/lib/fetch-all";
import { LIVE_STATUSES } from "@/lib/money";
import { freePeriods, occupiedRoomIds, roomStatusToday } from "@/lib/stays";
import { roomStatusTone } from "@/lib/badge-tones";
import { ROOM_STATUS_LABELS, ADMIN_ROOM_STATUS_OPTIONS } from "@/lib/constants";
import { roomFormSchema, type RoomFormValues } from "@/lib/schemas";
import type { Booking, Room } from "@/lib/database.types";

type RoomStay = Pick<Booking, "id" | "room_id" | "check_in" | "check_out" | "booking_status">;
type RoomBooking = Pick<Booking, "id" | "check_in" | "check_out"> & { guest: { full_name: string } | null };

export default function Rooms() {
  const { isAdmin } = useAuth();
  const [searchParams] = useSearchParams();
  const [rooms, setRooms] = React.useState<Room[]>([]);
  const [stays, setStays] = React.useState<RoomStay[]>([]);
  const [today, setToday] = React.useState(todayISO);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState(false);
  const [editing, setEditing] = React.useState<Room | "new" | null>(null);
  const [deleting, setDeleting] = React.useState<Room | null>(null);
  const [viewing, setViewing] = React.useState<Room | null>(null);
  const [highlightId, setHighlightId] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    const day = todayISO();
    try {
      const [roomsRes, liveStays] = await Promise.all([
        supabase.from("rooms").select("*").order("room_number"),
        fetchAll<RoomStay>((from, to) =>
          supabase
            .from("bookings")
            .select("id, room_id, check_in, check_out, booking_status")
            .in("booking_status", [...LIVE_STATUSES])
            .gt("check_out", day)
            .order("id")
            .range(from, to)
        ),
      ]);
      if (roomsRes.error) throw roomsRes.error;
      setRooms(roomsRes.data as Room[]);
      setStays(liveStays);
      setToday(day);
      setLoadError(false);
    } catch {
      // Never show a room as available when we do not know who is staying.
      setLoadError(true);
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

  // Show the new details in the open room after it is edited.
  React.useEffect(() => {
    if (!viewing) return;
    const fresh = rooms.find((x) => x.id === viewing.id);
    if (fresh && fresh !== viewing) setViewing(fresh);
  }, [rooms, viewing]);

  const occupied = React.useMemo(() => occupiedRoomIds(stays, today), [stays, today]);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-bold text-slate-900 dark:text-slate-100">Rooms</h1>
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
                "group flex cursor-pointer gap-3 p-3 sm:block sm:p-2.5",
                highlightId === r.id && "ring-2 ring-brand-400"
              )}
            >
              <div className="h-28 w-24 shrink-0 overflow-hidden rounded-2xl sm:h-40 sm:w-full">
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
              </div>

              <div className="min-w-0 flex-1 sm:px-2 sm:pb-2 sm:pt-4">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <p className="text-[17px] font-bold tracking-[-0.01em] text-slate-900 dark:text-slate-100">Room {r.room_number}</p>
                  <span className="flex flex-wrap gap-1.5">
                    <RoomStatusBadges saved={r.status} occupied={occupied.has(r.id)} />
                  </span>
                </div>
                <p className="text-sm text-slate-500 dark:text-slate-400">{r.room_type}</p>
                <FreeDates
                  className="mt-3"
                  periods={freePeriods(stays.filter((b) => b.room_id === r.id), today)}
                  today={today}
                  savedStatus={r.status}
                  short
                />
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[15px] font-bold text-slate-900 dark:text-slate-100">
                    {formatCurrency(r.price)} <span className="text-[13px] font-normal text-slate-500 dark:text-slate-400">a night</span>
                  </p>
                  {isAdmin && (
                    // The card itself opens the room, so its buttons must not.
                    <div onClick={(e) => e.stopPropagation()}>
                      <RowActions onEdit={() => setEditing(r)} onDelete={() => setDeleting(r)} />
                    </div>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <RoomDetailDialog
        room={viewing}
        onClose={() => setViewing(null)}
        onEdit={isAdmin ? setEditing : undefined}
        onDelete={isAdmin ? setDeleting : undefined}
      />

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
            setViewing(null);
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

function RoomDetailDialog({
  room,
  onClose,
  onEdit,
  onDelete,
}: {
  room: Room | null;
  onClose: () => void;
  onEdit?: (room: Room) => void;
  onDelete?: (room: Room) => void;
}) {
  const [bookings, setBookings] = React.useState<RoomBooking[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [failed, setFailed] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  const roomId = room?.id;

  React.useEffect(() => {
    setLoading(true);
    if (!roomId) return;
    let stale = false;
    supabase
      .from("bookings")
      .select("id, check_in, check_out, guest:guests(full_name)")
      .eq("room_id", roomId)
      .in("booking_status", [...LIVE_STATUSES])
      .order("check_in")
      .then(({ data, error }) => {
        if (stale) return;
        setFailed(!!error);
        setBookings((data as unknown as RoomBooking[]) ?? []);
        setLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [roomId, attempt]);

  if (!room) return null;

  const today = todayISO();
  const periods = freePeriods(bookings, today);
  const occupied = periods[0].from > today;
  const upcoming = bookings.filter((b) => b.check_out > today);

  return (
    <DetailScreen
      open={!!room}
      onClose={onClose}
      title={`Room ${room.room_number}`}
      wide
      actions={
        <>
          {onEdit && <RoundButton label="Edit room" icon={Pencil} onClick={() => onEdit(room)} />}
          {onDelete && <RoundButton label="Delete room" icon={Trash2} danger onClick={() => onDelete(room)} />}
        </>
      }
    >
      <DetailColumns
        left={
          <>
            {room.image_url && <img src={room.image_url} alt={`Room ${room.room_number}`} className="aspect-[4/3] w-full rounded-3xl object-cover" />}
            <DetailCard title={room.room_type} trailing={!loading && !failed && <RoomStatusBadges saved={room.status} occupied={occupied} />}>
              <div>
                <p className="text-sm text-slate-500 dark:text-slate-400">Price for one night</p>
                <p className="text-[28px] font-extrabold leading-tight tracking-[-0.03em] text-slate-900 dark:text-slate-100">{formatCurrency(room.price)}</p>
              </div>
            </DetailCard>
          </>
        }
        right={
          <DetailCard title="Booked days">
            {loading ? (
              <PageLoader rows={3} />
            ) : failed ? (
              <LoadError message="Couldn't load the bookings of this room." onRetry={() => setAttempt((n) => n + 1)} />
            ) : (
              <>
                <FreeDates periods={periods} today={today} savedStatus={room.status} />
                <RoomCalendar bookedRanges={bookings} />
                {upcoming.length > 0 && (
                  <ul className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
                    {upcoming.map((b) => {
                      const name = b.guest?.full_name?.trim() || "Guest";
                      return (
                        <li key={b.id}>
                          <Link
                            to={`/bookings?highlight=${b.id}`}
                            className="flex items-center gap-3 rounded-2xl py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 dark:focus-visible:ring-brand-400"
                          >
                            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-500 font-bold text-white dark:bg-brand-400 dark:text-navy-900">
                              {Array.from(name)[0].toUpperCase()}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[15px] font-bold text-slate-900 dark:text-slate-100">{name}</span>
                              <span className="block text-sm text-slate-500 dark:text-slate-400">
                                {formatDate(b.check_in)} to {formatDate(b.check_out)}
                              </span>
                            </span>
                            <ChevronRight className="h-5 w-5 shrink-0 text-slate-400 dark:text-slate-500" />
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
          </DetailCard>
        }
      />
    </DetailScreen>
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
    setValue,
    watch,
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
          <Label>Photo</Label>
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
              <span className="text-xs font-medium">{uploading ? "Uploading…" : "Add a photo"}</span>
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
          <Label>Room number</Label>
          <Input {...register("room_number")} error={errors.room_number?.message} />
          <FieldError message={errors.room_number?.message} />
        </div>
        <div>
          <Label>Room type</Label>
          <Input {...register("room_type")} placeholder="Standard, Deluxe, Suite…" error={errors.room_type?.message} />
          <FieldError message={errors.room_type?.message} />
        </div>
        <div>
          <Label>Price a night</Label>
          <Input type="number" min={0} {...register("price", { valueAsNumber: true })} error={errors.price?.message} />
          <FieldError message={errors.price?.message} />
        </div>
        <div>
          <ChoiceButtons
            legend="Is the room ready?"
            options={ADMIN_ROOM_STATUS_OPTIONS as Record<RoomFormValues["status"], string>}
            value={watch("status")}
            onChange={(v) => setValue("status", v)}
          />
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">"Occupied" shows by itself when a guest is staying.</p>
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
