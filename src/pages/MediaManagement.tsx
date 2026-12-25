import * as React from "react";
import { toast } from "sonner";
import { Plus, ArrowUp, ArrowDown, ImagePlus, Film, Power, BedDouble } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ChoiceButtons, FilterChips, MoreSection } from "@/components/ui/choice";
import { RowActions } from "@/components/ui/row-menu";
import { Dialog, ConfirmDialog } from "@/components/ui/dialog";
import { Input, Label, Select } from "@/components/ui/input";
import { EmptyState, PageLoader } from "@/components/ui/misc";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/useAuth";
import { formatDate } from "@/lib/utils";
import type { MediaItem, MediaCategory } from "@/lib/database.types";

interface RoomOption {
  id: string;
  room_number: string;
  room_type: string;
}

const roomLabel = (r: RoomOption) => `${r.room_number} · ${r.room_type}`;

const BUCKET = "site-media";
const MAX_BYTES = 50 * 1024 * 1024;
// Allow-list (not block-list): only these MIME types and extensions are accepted.
const ALLOWED: Record<string, "image" | "video"> = {
  "image/jpeg": "image",
  "image/png": "image",
  "image/webp": "image",
  "image/gif": "image",
  "video/mp4": "video",
  "video/webm": "video",
  "video/quicktime": "video",
};
const EXT_OK = /\.(jpe?g|png|webp|gif|mp4|webm|mov)$/i;

const CATEGORIES: { value: MediaCategory; label: string }[] = [
  { value: "gallery", label: "Gallery" },
  { value: "cafe", label: "Cafe" },
  { value: "rooms", label: "Rooms" },
  { value: "video_tour", label: "Video tour" },
  { value: "banner", label: "Top of home page" },
  { value: "other", label: "Other" },
];

function Preview({ item, className }: { item: Pick<MediaItem, "media_type" | "file_url">; className?: string }) {
  return item.media_type === "video" ? (
    <video src={item.file_url} className={className} controls preload="metadata" />
  ) : (
    <img src={item.file_url} alt="" className={className} loading="lazy" />
  );
}

export default function MediaManagement() {
  const { isAdmin, profile } = useAuth();
  const [items, setItems] = React.useState<MediaItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [editing, setEditing] = React.useState<MediaItem | "new" | null>(null);
  const [deleting, setDeleting] = React.useState<MediaItem | null>(null);
  const [previewing, setPreviewing] = React.useState<MediaItem | null>(null);
  const [deletingBusy, setDeletingBusy] = React.useState(false);
  const [rooms, setRooms] = React.useState<RoomOption[]>([]);
  const [show, setShow] = React.useState<"all" | MediaCategory>("all");

  const load = React.useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase.from("media_items").select("*").order("category").order("sort_order");
    if (error) toast.error(error.message);
    setItems((data as MediaItem[]) ?? []);
    setLoading(false);
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  // Rooms for the optional "Room" link (AI assistant, Step 7).
  React.useEffect(() => {
    supabase
      .from("rooms")
      .select("id, room_number, room_type")
      .order("room_number")
      .then(({ data }) => setRooms((data as RoomOption[]) ?? []));
  }, []);

  const toggleActive = async (m: MediaItem) => {
    const { error } = await supabase.from("media_items").update({ is_active: !m.is_active, updated_at: new Date().toISOString() }).eq("id", m.id);
    if (error) return toast.error(error.message);
    load();
  };

  // Reorder: swap sort_order with the neighbour in the same category.
  const move = async (m: MediaItem, dir: -1 | 1) => {
    const same = items.filter((i) => i.category === m.category);
    const idx = same.findIndex((i) => i.id === m.id);
    const other = same[idx + dir];
    if (!other) return;
    const a = m.sort_order === other.sort_order ? m.sort_order + dir : m.sort_order;
    const [r1, r2] = await Promise.all([
      supabase.from("media_items").update({ sort_order: other.sort_order }).eq("id", m.id),
      supabase.from("media_items").update({ sort_order: a }).eq("id", other.id),
    ]);
    if (r1.error || r2.error) return toast.error((r1.error ?? r2.error)!.message);
    load();
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setDeletingBusy(true);
    const { error } = await supabase.from("media_items").delete().eq("id", deleting.id);
    if (error) {
      setDeletingBusy(false);
      return toast.error(error.message);
    }
    // Row is gone; best-effort removal of the stored file.
    await supabase.storage.from(BUCKET).remove([deleting.storage_path]);
    setDeletingBusy(false);
    setDeleting(null);
    toast.success("Media deleted");
    load();
  };

  const usedCategories = CATEGORIES.filter((c) => items.some((i) => i.category === c.value));
  const shown = show === "all" ? items : items.filter((i) => i.category === show);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-semibold text-slate-900 dark:text-slate-100">Photos and Videos</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            What guests see on the website
          </p>
        </div>
        <Button size="sm" onClick={() => setEditing("new")}>
          <Plus className="h-4 w-4" /> Add
        </Button>
      </div>

      {usedCategories.length > 1 && (
        <FilterChips label="Show" options={[{ value: "all", label: "All" }, ...usedCategories]} value={show} onChange={setShow} />
      )}

      {loading ? (
        <Card>
          <PageLoader />
        </Card>
      ) : shown.length === 0 ? (
        <Card>
          <EmptyState title="No photos or videos here" description="Until you add some, the website keeps showing its built-in photos and videos." icon={<ImagePlus className="h-6 w-6" />} />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((m) => {
            const room = rooms.find((x) => x.id === m.room_id);
            const same = items.filter((i) => i.category === m.category);
            const place = same.findIndex((i) => i.id === m.id);
            return (
              <Card key={m.id} className="flex gap-3 p-3">
                <button
                  onClick={() => setPreviewing(m)}
                  aria-label={`Open ${m.title}`}
                  className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-slate-100 dark:bg-slate-800"
                >
                  {m.media_type === "video" ? (
                    <Film className="h-7 w-7 text-slate-400 dark:text-slate-500" />
                  ) : (
                    <img src={m.file_url} alt="" className="h-full w-full object-cover" loading="lazy" />
                  )}
                </button>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base font-semibold text-slate-900 dark:text-slate-100">{m.title}</p>
                  <p className="truncate text-sm text-slate-600 dark:text-slate-400">
                    {CATEGORIES.find((c) => c.value === m.category)?.label ?? m.category}
                    {room ? ` · Room ${room.room_number}` : ""}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Added {formatDate(m.created_at)}</p>
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1">
                    <Badge tone={m.is_active ? "green" : "slate"}>{m.is_active ? "Showing" : "Hidden"}</Badge>
                    <RowActions
                      onEdit={() => setEditing(m)}
                      onDelete={isAdmin ? () => setDeleting(m) : undefined}
                      items={[
                        { label: m.is_active ? "Hide from website" : "Show on website", icon: Power, onClick: () => toggleActive(m) },
                        ...(place > 0 ? [{ label: "Move earlier", icon: ArrowUp, onClick: () => move(m, -1) }] : []),
                        ...(place < same.length - 1 ? [{ label: "Move later", icon: ArrowDown, onClick: () => move(m, 1) }] : []),
                      ]}
                    />
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {editing && (
        <MediaForm
          item={editing === "new" ? null : editing}
          userId={profile?.id ?? null}
          rooms={rooms}
          canDeleteFiles={isAdmin}
          nextOrder={items.length ? Math.max(...items.map((i) => i.sort_order)) + 1 : 0}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}

      <Dialog open={!!previewing} onClose={() => setPreviewing(null)} title={previewing?.title ?? "Preview"} className="max-w-2xl">
        {previewing && <Preview item={previewing} className="max-h-[70vh] w-full rounded-xl object-contain" />}
      </Dialog>

      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={confirmDelete}
        title="Delete this photo or video?"
        description={`"${deleting?.title ?? ""}" will be removed from the website and its file deleted. This can't be undone.`}
        confirmLabel="Delete"
        destructive
        loading={deletingBusy}
      />
    </div>
  );
}

function MediaForm({
  item,
  userId,
  rooms,
  canDeleteFiles,
  nextOrder,
  onClose,
  onSaved,
}: {
  item: MediaItem | null;
  userId: string | null;
  rooms: RoomOption[];
  canDeleteFiles: boolean;
  nextOrder: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [title, setTitle] = React.useState(item?.title ?? "");
  const [caption, setCaption] = React.useState(item?.caption ?? "");
  const [category, setCategory] = React.useState<MediaCategory>(item?.category ?? "gallery");
  const [active, setActive] = React.useState(item?.is_active ?? true);
  const [roomId, setRoomId] = React.useState(item?.room_id ?? "");
  const [file, setFile] = React.useState<File | null>(null);
  const [saving, setSaving] = React.useState(false);

  const onPick = (f: File | null) => {
    if (!f) return setFile(null);
    if (!ALLOWED[f.type] || !EXT_OK.test(f.name)) {
      toast.error("Only JPG, PNG, WebP, GIF images or MP4, WebM, MOV videos are allowed");
      return;
    }
    if (f.size > MAX_BYTES) {
      toast.error("File is too large (max 50 MB)");
      return;
    }
    setFile(f);
  };

  const save = async () => {
    if (!title.trim()) return toast.error("Title is required");
    if (!item && !file) return toast.error("Choose a file to upload");
    setSaving(true);
    try {
      let fields: Partial<MediaItem> = {};
      let oldPath: string | null = null;
      if (file) {
        const ext = (file.name.split(".").pop() ?? "bin").toLowerCase();
        const path = `${category}/${crypto.randomUUID()}.${ext}`;
        const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false });
        if (upErr) throw upErr;
        const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
        fields = { file_url: data.publicUrl, storage_path: path, media_type: ALLOWED[file.type] };
        oldPath = item?.storage_path ?? null;
      }
      const base = {
        title: title.trim(),
        caption: caption.trim() || null,
        category,
        room_id: roomId || null,
        is_active: active,
        updated_at: new Date().toISOString(),
      };
      if (item) {
        const { error } = await supabase.from("media_items").update({ ...base, ...fields }).eq("id", item.id);
        if (error) throw error;
        // Replaced file: only admin may delete stored files, so for reception the old file just stays.
        if (oldPath && canDeleteFiles) await supabase.storage.from(BUCKET).remove([oldPath]);
      } else {
        const { error } = await supabase.from("media_items").insert({ ...base, ...fields, sort_order: nextOrder, created_by: userId });
        if (error) throw error;
      }
      toast.success(item ? "Media updated" : "Media added");
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onClose={onClose} title={item ? "Edit photo or video" : "Add photo or video"} className="max-w-md">
      <div className="space-y-4">
        <div>
          <Label>Title</Label>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Rooftop sunset" />
        </div>
        <ChoiceButtons
          legend="Where does it show?"
          options={Object.fromEntries(CATEGORIES.map((c) => [c.value, c.label])) as Record<MediaCategory, string>}
          value={category}
          onChange={setCategory}
        />
        {category === "banner" && (
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500 dark:bg-slate-800 dark:text-slate-400">
            The first video in the list plays at the top of the home page. Use a short MP4 under 50 MB that works without sound.
          </p>
        )}
        <div>
          <Label>{item ? "Replace file (optional)" : "File"}</Label>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
            onChange={(e) => onPick(e.target.files?.[0] ?? null)}
            className="block w-full text-sm text-slate-600 dark:text-slate-300"
          />
          {item && !file && <Preview item={item} className="mt-2 max-h-32 rounded-lg" />}
        </div>
        <ChoiceButtons
          legend="Show it on the website now?"
          options={{ on: "Yes", off: "No, hide it" }}
          value={active ? "on" : "off"}
          onChange={(v) => setActive(v === "on")}
        />
        <MoreSection title="Room and caption" hint={roomId || caption ? "Added" : "Optional"} icon={BedDouble}>
          <div className="space-y-4">
            <div>
              <Label>Room</Label>
              <Select value={roomId} onChange={(e) => setRoomId(e.target.value)}>
                <option value="">No room</option>
                {rooms.map((r) => (
                  <option key={r.id} value={r.id}>{roomLabel(r)}</option>
                ))}
              </Select>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Choose the room so the AI can send the right video. For WhatsApp, keep videos under 16 MB.
              </p>
            </div>
            <div>
              <Label>Caption</Label>
              <Input value={caption} onChange={(e) => setCaption(e.target.value)} />
            </div>
          </div>
        </MoreSection>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={saving}>Save</Button>
        </div>
      </div>
    </Dialog>
  );
}
