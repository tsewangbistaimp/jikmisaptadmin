import * as React from "react";
import { toast } from "sonner";
import { Plus, Eye, FileText, Power, ScanText } from "lucide-react";
import { Card, RowIcon } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ChoiceButtons } from "@/components/ui/choice";
import { RowActions } from "@/components/ui/row-menu";
import { Dialog, ConfirmDialog } from "@/components/ui/dialog";
import { Input, Label } from "@/components/ui/input";
import { EmptyState, PageLoader } from "@/components/ui/misc";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/useAuth";
import { formatDate } from "@/lib/utils";
import { extractPdfText, wordCount } from "@/lib/pdfText";

// PDF library (AI assistant, Step 9). Staff add/edit/switch PDFs on or off;
// only admin deletes. Public PDFs live in the public "documents-public"
// bucket, Guests only PDFs in the private "documents-private" bucket (the
// database checks that the bucket matches). The AI starts using these in Step 10.
// Step 17: the text inside each PDF is read in the browser when it is
// uploaded (or with "Read text") and saved, so the AI can answer from it.

type Visibility = "public" | "guests_only";

interface DocumentRow {
  id: string;
  title: string;
  description: string | null;
  visibility: Visibility;
  storage_bucket: "documents-public" | "documents-private";
  storage_path: string;
  file_size: number | null;
  is_active: boolean;
  sort_order: number;
  content_text: string | null;
  content_read_at: string | null;
  created_at: string;
  updated_at: string;
}

const MAX_BYTES = 20 * 1024 * 1024;
const bucketFor = (v: Visibility) => (v === "public" ? "documents-public" : "documents-private");

function formatSize(bytes: number | null) {
  if (!bytes) return "—";
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Opens a PDF in a new tab: public link for Public, a 5-minute signed link for Guests only. */
async function openDocument(d: DocumentRow) {
  if (d.storage_bucket === "documents-public") {
    const { data } = supabase.storage.from(d.storage_bucket).getPublicUrl(d.storage_path);
    window.open(data.publicUrl, "_blank", "noopener");
    return;
  }
  const { data, error } = await supabase.storage.from(d.storage_bucket).createSignedUrl(d.storage_path, 300);
  if (error || !data) return toast.error(error?.message ?? "Could not open the file");
  window.open(data.signedUrl, "_blank", "noopener");
}

/** Reads a PDF's text and saves it. Returns the text, or null if it failed. */
async function readAndSaveText(id: string, file: Blob): Promise<string | null> {
  try {
    const text = await extractPdfText(file);
    const { error } = await supabase
      .from("documents")
      .update({ content_text: text, content_read_at: new Date().toISOString() })
      .eq("id", id);
    if (error) throw error;
    return text;
  } catch (err) {
    console.error("Could not read the PDF text", err);
    return null;
  }
}

function AiReadBadge({ d }: { d: DocumentRow }) {
  if (d.content_text === null) return <Badge tone="slate">AI has not read it yet</Badge>;
  if (d.content_text === "") return <Badge tone="amber">AI cannot read it</Badge>;
  return <Badge tone="green">AI can read it ({wordCount(d.content_text).toLocaleString()} words)</Badge>;
}

export default function Documents() {
  const { isAdmin } = useAuth();
  const [docs, setDocs] = React.useState<DocumentRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [editing, setEditing] = React.useState<DocumentRow | "new" | null>(null);
  const [deleting, setDeleting] = React.useState<DocumentRow | null>(null);
  const [deletingBusy, setDeletingBusy] = React.useState(false);
  const [readingId, setReadingId] = React.useState<string | null>(null);

  const readText = async (d: DocumentRow) => {
    setReadingId(d.id);
    toast.info(`Reading "${d.title}"…`);
    const { data, error } = await supabase.storage.from(d.storage_bucket).download(d.storage_path);
    const text = error || !data ? null : await readAndSaveText(d.id, data);
    setReadingId(null);
    if (text === null) return toast.error("Could not read this PDF. Try again, or check the file opens.");
    toast.success(text ? `The AI can now read "${d.title}"` : "This PDF has no text to read. Add the information on the AI Knowledge page instead.");
    load();
  };

  const load = React.useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase.from("documents").select("*").order("sort_order").order("title");
    if (error) toast.error(error.message);
    setDocs((data as DocumentRow[]) ?? []);
    setLoading(false);
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  const toggleActive = async (d: DocumentRow) => {
    const { error } = await supabase.from("documents").update({ is_active: !d.is_active }).eq("id", d.id);
    if (error) return toast.error(error.message);
    load();
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setDeletingBusy(true);
    const { error } = await supabase.from("documents").delete().eq("id", deleting.id);
    if (error) {
      setDeletingBusy(false);
      return toast.error(error.message);
    }
    // Row is gone; best-effort removal of the stored file (admin only).
    await supabase.storage.from(deleting.storage_bucket).remove([deleting.storage_path]);
    setDeletingBusy(false);
    setDeleting(null);
    toast.success("Document deleted");
    load();
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-bold text-slate-900 dark:text-slate-100">Documents</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            PDFs the AI can share with guests, like house rules
          </p>
        </div>
        <Button size="sm" onClick={() => setEditing("new")}>
          <Plus className="h-4 w-4" /> Add PDF
        </Button>
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <PageLoader />
        ) : docs.length === 0 ? (
          <EmptyState title="No PDFs yet" description="Add your first PDF, like house rules or a welcome guide." icon={<FileText className="h-6 w-6" />} />
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800 px-4">
            {docs.map((d) => (
              <li key={d.id} className="space-y-3 py-4 md:flex md:items-center md:justify-between md:gap-4 md:space-y-0">
                <div className="flex min-w-0 gap-3 md:flex-1">
                  <RowIcon icon={FileText} />
                  <div className="min-w-0 flex-1">
                    <p className="text-base font-semibold text-slate-900 dark:text-slate-100">{d.title}</p>
                    {d.description && <p className="line-clamp-2 text-sm text-slate-600 dark:text-slate-400">{d.description}</p>}
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <Badge tone={d.is_active ? "green" : "slate"}>{d.is_active ? "On" : "Off"}</Badge>
                      <Badge tone={d.visibility === "public" ? "blue" : "amber"}>{d.visibility === "public" ? "Everyone" : "Guests only"}</Badge>
                      <AiReadBadge d={d} />
                    </div>
                    <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                      {formatSize(d.file_size)} · Changed {formatDate(d.updated_at)}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => openDocument(d)}>
                    <Eye className="h-4 w-4" /> Open
                  </Button>
                  <RowActions
                    onEdit={() => setEditing(d)}
                    onDelete={isAdmin ? () => setDeleting(d) : undefined}
                    items={[
                      { label: d.is_active ? "Switch off" : "Switch on", icon: Power, onClick: () => toggleActive(d) },
                      {
                        label: "Let the AI read it",
                        icon: ScanText,
                        onClick: () => {
                          if (readingId === null) readText(d);
                        },
                      },
                    ]}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {editing && (
        <DocumentForm
          doc={editing === "new" ? null : editing}
          canDeleteFiles={isAdmin}
          nextOrder={docs.length ? Math.max(...docs.map((d) => d.sort_order)) + 1 : 0}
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
        title="Delete this PDF?"
        description={`"${deleting?.title ?? ""}" and its file will be deleted. This can't be undone.`}
        confirmLabel="Delete"
        destructive
        loading={deletingBusy}
      />
    </div>
  );
}

function DocumentForm({
  doc,
  canDeleteFiles,
  nextOrder,
  onClose,
  onSaved,
}: {
  doc: DocumentRow | null;
  canDeleteFiles: boolean;
  nextOrder: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [title, setTitle] = React.useState(doc?.title ?? "");
  const [description, setDescription] = React.useState(doc?.description ?? "");
  const [visibility, setVisibility] = React.useState<Visibility>(doc?.visibility ?? "public");
  const [active, setActive] = React.useState(doc?.is_active ?? true);
  const [file, setFile] = React.useState<File | null>(null);
  const [saving, setSaving] = React.useState(false);

  // Public and Guests only PDFs are kept in different places, so changing it needs the file again.
  const visibilityChanged = !!doc && doc.visibility !== visibility;

  const onPick = (f: File | null) => {
    if (!f) return setFile(null);
    if (f.type !== "application/pdf" || !/\.pdf$/i.test(f.name)) {
      toast.error("Only PDF files are allowed");
      return;
    }
    if (f.size > MAX_BYTES) {
      toast.error("File is too large (max 20 MB)");
      return;
    }
    setFile(f);
  };

  const save = async () => {
    if (!title.trim()) return toast.error("Title is required");
    if (!doc && !file) return toast.error("Choose a PDF to upload");
    if (visibilityChanged && !file) return toast.error("Changing Public / Guests only needs the PDF again: choose the file");
    if (description.length > 1000) return toast.error("Description is too long (max 1000 characters)");
    setSaving(true);
    try {
      let fileFields: Partial<DocumentRow> = {};
      let old: { bucket: string; path: string } | null = null;
      if (file) {
        const bucket = bucketFor(visibility);
        const path = `${crypto.randomUUID()}.pdf`;
        const { error: upErr } = await supabase.storage.from(bucket).upload(path, file, { contentType: "application/pdf", upsert: false });
        if (upErr) throw upErr;
        fileFields = { storage_bucket: bucket, storage_path: path, file_size: file.size };
        if (doc) old = { bucket: doc.storage_bucket, path: doc.storage_path };
      }
      const base = { title: title.trim(), description: description.trim() || null, visibility, is_active: active };
      let savedId = doc?.id ?? null;
      if (doc) {
        const { error } = await supabase.from("documents").update({ ...base, ...fileFields }).eq("id", doc.id);
        if (error) throw error;
        // Replaced file: only admin may delete stored files, so for reception the old file just stays.
        if (old && canDeleteFiles) await supabase.storage.from(old.bucket).remove([old.path]);
      } else {
        const { data: row, error } = await supabase
          .from("documents")
          .insert({ ...base, ...fileFields, sort_order: nextOrder })
          .select("id")
          .single();
        if (error) throw error;
        savedId = row.id;
      }
      toast.success(doc ? "PDF updated" : "PDF added");
      // Step 17: read the new file's text for the AI. If it fails, the PDF is still saved.
      if (file && savedId) {
        const text = await readAndSaveText(savedId, file);
        if (text === null) toast.error('The PDF is saved, but its text could not be read. Press More, then "Let the AI read it", to try again.');
        else if (!text) toast.warning("This PDF has no text the AI can read (scanned?). Add the information on the AI Knowledge page instead.");
      }
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onClose={onClose} title={doc ? "Edit PDF" : "Add PDF"} className="max-w-md">
      <div className="space-y-4">
        <div>
          <Label>Title</Label>
          <Input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. House rules" />
        </div>
        <div>
          <Label>Short description (optional)</Label>
          <Input value={description} maxLength={1000} onChange={(e) => setDescription(e.target.value)} placeholder="What is in this PDF?" />
        </div>
        <div>
          <ChoiceButtons
            legend="Who can get it?"
            options={{ public: "Everyone", guests_only: "Only guests with a booking" }}
            value={visibility}
            onChange={setVisibility}
          />
          {visibilityChanged && (
            <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">Changing this needs the PDF again: choose the file below.</p>
          )}
        </div>
        <div>
          <Label>{doc ? "Replace PDF (optional)" : "PDF file (max 20 MB)"}</Label>
          <input
            type="file"
            accept="application/pdf,.pdf"
            onChange={(e) => onPick(e.target.files?.[0] ?? null)}
            className="block w-full text-sm text-slate-600 dark:text-slate-300"
          />
        </div>
        <ChoiceButtons
          legend="May the AI share it now?"
          options={{ on: "Yes", off: "No, hide it" }}
          value={active ? "on" : "off"}
          onChange={(v) => setActive(v === "on")}
        />
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={saving}>Save</Button>
        </div>
      </div>
    </Dialog>
  );
}
