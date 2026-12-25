import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { Plus, Pencil, Trash2, BookOpen } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Dialog, ConfirmDialog } from "@/components/ui/dialog";
import { Input, Label, Select, Textarea, FieldError } from "@/components/ui/input";
import { EmptyState, PageLoader } from "@/components/ui/misc";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/useAuth";

// AI Knowledge (AI assistant, Step 3a): facts that Jikmis Assistant may use,
// e.g. check-in times, house rules, Wi-Fi, directions, FAQs. Admin and
// reception can add and edit; only admin can delete (enforced by the
// database, see migration 20261213050000_ai_knowledge_items.sql).

const CATEGORIES = [
  { value: "about", label: "About the apartment" },
  { value: "rooms_facilities", label: "Rooms & facilities" },
  { value: "check_in_out", label: "Check-in & check-out" },
  { value: "payment", label: "Payment policy" },
  { value: "wifi", label: "Wi-Fi" },
  { value: "house_rules", label: "House rules" },
  { value: "faq", label: "FAQ" },
  { value: "location", label: "Location & directions" },
  { value: "emergency", label: "Emergency" },
  { value: "services", label: "Guest services" },
  { value: "other", label: "Other" },
] as const;

type KnowledgeCategory = (typeof CATEGORIES)[number]["value"];
type KnowledgeVisibility = "public" | "guests_only";

interface KnowledgeItem {
  id: string;
  title: string;
  category: KnowledgeCategory;
  content: string;
  visibility: KnowledgeVisibility;
  is_active: boolean;
  sort_order: number;
  updated_at: string;
}

const MAX_CONTENT = 4000;

const categoryLabel = (c: string) => CATEGORIES.find((x) => x.value === c)?.label ?? c;

const formSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(120, "Keep the title under 120 characters"),
  category: z.enum(CATEGORIES.map((c) => c.value) as [KnowledgeCategory, ...KnowledgeCategory[]]),
  content: z.string().trim().min(1, "Write the information").max(MAX_CONTENT, `Keep it under ${MAX_CONTENT} characters`),
  visibility: z.enum(["public", "guests_only"]),
  is_active: z.enum(["on", "off"]),
});
type FormValues = z.infer<typeof formSchema>;

const EMPTY: FormValues = { title: "", category: "faq", content: "", visibility: "public", is_active: "on" };

export default function AiKnowledge() {
  const { isAdmin } = useAuth();
  const [items, setItems] = React.useState<KnowledgeItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [editing, setEditing] = React.useState<KnowledgeItem | "new" | null>(null);
  const [deleting, setDeleting] = React.useState<KnowledgeItem | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("knowledge_items")
      .select("id, title, category, content, visibility, is_active, sort_order, updated_at")
      .order("category")
      .order("sort_order")
      .order("title");
    if (error) toast.error(error.message);
    setItems((data as KnowledgeItem[]) ?? []);
    setLoading(false);
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  const actions = (item: KnowledgeItem) => (
    <div className="flex justify-end gap-1">
      <button
        title="Edit"
        onClick={() => setEditing(item)}
        className="rounded-full p-2 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 md:p-1.5"
      >
        <Pencil className="h-4 w-4" />
      </button>
      {isAdmin && (
        <button
          title="Delete"
          onClick={() => setDeleting(item)}
          className="rounded-full p-2 text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 md:p-1.5"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      )}
    </div>
  );

  const badges = (item: KnowledgeItem) => (
    <>
      <Badge tone={item.visibility === "public" ? "blue" : "violet"}>
        {item.visibility === "public" ? "Public" : "Guests only"}
      </Badge>
      <Badge tone={item.is_active ? "green" : "slate"}>{item.is_active ? "On" : "Off"}</Badge>
    </>
  );

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-semibold text-slate-900 dark:text-slate-100">AI Knowledge</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Facts Jikmis Assistant may tell guests: rules, check-in times, Wi-Fi, directions and FAQs. Prices and free rooms
            are not written here; the assistant always checks those live.
          </p>
        </div>
        <Button size="sm" onClick={() => setEditing("new")} className="shrink-0">
          <Plus className="h-4 w-4" /> Add Item
        </Button>
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <PageLoader />
        ) : items.length === 0 ? (
          <EmptyState
            title="No knowledge yet"
            description="Add your check-in times, house rules and common questions so the assistant can answer them."
            icon={<BookOpen className="h-5 w-5" />}
          />
        ) : (
          <>
            <div className="hidden md:block">
              <Table>
                <THead>
                  <TR>
                    <TH>Title</TH>
                    <TH>Category</TH>
                    <TH>Who can see</TH>
                    <TH className="text-right">Actions</TH>
                  </TR>
                </THead>
                <TBody>
                  {items.map((item) => (
                    <TR key={item.id}>
                      <TD className="max-w-md">
                        <p className="font-medium text-slate-900 dark:text-slate-100">{item.title}</p>
                        <p className="truncate text-xs text-slate-500 dark:text-slate-400">{item.content}</p>
                      </TD>
                      <TD>{categoryLabel(item.category)}</TD>
                      <TD>
                        <div className="flex flex-wrap gap-1">{badges(item)}</div>
                      </TD>
                      <TD>{actions(item)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 md:hidden">
              {items.map((item) => (
                <div key={item.id} className="flex items-start justify-between gap-3 p-4">
                  <div className="min-w-0 space-y-1">
                    <p className="font-medium text-slate-900 dark:text-slate-100">{item.title}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{categoryLabel(item.category)}</p>
                    <div className="flex flex-wrap gap-1">{badges(item)}</div>
                  </div>
                  <div className="shrink-0">{actions(item)}</div>
                </div>
              ))}
            </div>
          </>
        )}
      </Card>

      <KnowledgeFormDialog
        item={editing === "new" ? null : editing}
        open={editing !== null}
        onClose={() => setEditing(null)}
        onSaved={load}
      />

      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title={`Delete "${deleting?.title}"?`}
        description="The assistant will stop using this information. To hide it for a while instead, edit it and switch it Off."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!deleting) return;
          const { error } = await supabase.from("knowledge_items").delete().eq("id", deleting.id);
          if (error) toast.error(error.message);
          else {
            toast.success("Item deleted");
            load();
          }
          setDeleting(null);
        }}
      />
    </div>
  );
}

function KnowledgeFormDialog({
  item,
  open,
  onClose,
  onSaved,
}: {
  item: KnowledgeItem | null;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(formSchema), defaultValues: EMPTY });

  React.useEffect(() => {
    if (open) {
      reset(
        item
          ? {
              title: item.title,
              category: item.category,
              content: item.content,
              visibility: item.visibility,
              is_active: item.is_active ? "on" : "off",
            }
          : EMPTY
      );
    }
  }, [open, item, reset]);

  const contentLength = (watch("content") ?? "").length;

  const onSubmit = async (values: FormValues) => {
    const row = {
      title: values.title,
      category: values.category,
      content: values.content,
      visibility: values.visibility,
      is_active: values.is_active === "on",
    };
    const { error } = item
      ? await supabase.from("knowledge_items").update(row).eq("id", item.id)
      : await supabase.from("knowledge_items").insert(row);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(item ? "Item updated" : "Item added");
    onSaved();
    onClose();
  };

  return (
    <Dialog open={open} onClose={onClose} title={item ? "Edit Item" : "Add Item"} className="max-w-lg">
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <div>
          <Label>Title</Label>
          <Input {...register("title")} placeholder="Check-in time, Wi-Fi, Parking…" error={errors.title?.message} />
          <FieldError message={errors.title?.message} />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <Label>Category</Label>
            <Select {...register("category")}>
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label>Who can see it</Label>
            <Select {...register("visibility")}>
              <option value="public">Public (anyone)</option>
              <option value="guests_only">Guests only (verified booking)</option>
            </Select>
          </div>
        </div>
        <div>
          <Label>Information</Label>
          <Textarea
            {...register("content")}
            rows={6}
            placeholder="Write it the way you'd tell a guest, e.g. Check-in is from 2 PM. Early check-in depends on availability."
            error={errors.content?.message}
          />
          <div className="mt-1 flex justify-between">
            <FieldError message={errors.content?.message} />
            <span className="ml-auto text-xs text-slate-400 dark:text-slate-500">
              {contentLength}/{MAX_CONTENT}
            </span>
          </div>
        </div>
        <div>
          <Label>Status</Label>
          <Select {...register("is_active")}>
            <option value="on">On (the assistant may use it)</option>
            <option value="off">Off (hidden from the assistant)</option>
          </Select>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={isSubmitting}>
            {item ? "Save Changes" : "Add Item"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
