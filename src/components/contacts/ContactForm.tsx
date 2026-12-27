import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { AlertTriangle, FileText, ImagePlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ChoiceButtons, MoreSection } from "@/components/ui/choice";
import { Dialog } from "@/components/ui/dialog";
import { FieldError, Input, Label, Select, Textarea } from "@/components/ui/input";
import { CONTACT_PHOTOS } from "@/hooks/useServiceContacts";
import { findDuplicate } from "@/lib/contacts";
import { contactFormSchema, type ContactFormValues } from "@/lib/schemas";
import { supabase } from "@/lib/supabase";
import type { ContactCategory, ServiceContactWithRelations } from "@/lib/database.types";

const PHOTO_PIXELS = 800;

/** A smaller copy of the photo, so the list loads fast on a phone. */
async function smallPhoto(file: File): Promise<Blob> {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, PHOTO_PIXELS / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const draw = canvas.getContext("2d");
  if (!draw) throw new Error("no canvas");
  // A logo with a see-through background gets a white one.
  draw.fillStyle = "white";
  draw.fillRect(0, 0, canvas.width, canvas.height);
  draw.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("no photo"))), "image/jpeg", 0.85));
}

/** Add or edit a contact. Only shown to admins, and the database checks this too. */
export function ContactForm({
  contact,
  contacts,
  categories,
  photo,
  onClose,
  onSaved,
  onOpenOther,
}: {
  /** Null for a new contact. */
  contact: ServiceContactWithRelations | null;
  contacts: ServiceContactWithRelations[];
  categories: ContactCategory[];
  photo?: string;
  onClose: () => void;
  onSaved: () => void;
  onOpenOther: (contact: ServiceContactWithRelations) => void;
}) {
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<ContactFormValues>({
    resolver: zodResolver(contactFormSchema),
    defaultValues: {
      name: contact?.name ?? "",
      category_id: contact?.category_id ?? "",
      phone: contact?.phone ?? "",
      whatsapp: contact?.whatsapp ?? "",
      alt_phone: contact?.alt_phone ?? "",
      company: contact?.company ?? "",
      address: contact?.address ?? "",
      description: contact?.description ?? "",
      availability: contact?.availability ?? "",
      notes: contact?.notes ?? "",
      is_active: contact?.is_active ?? true,
    },
  });
  const [newPhoto, setNewPhoto] = React.useState<{ blob: Blob; url: string } | null>(null);
  const [photoRemoved, setPhotoRemoved] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const shownPhoto = newPhoto?.url ?? (photoRemoved ? undefined : photo);

  React.useEffect(() => () => void (newPhoto && URL.revokeObjectURL(newPhoto.url)), [newPhoto]);

  const [name, phone, whatsapp, altPhone, isActive] = watch(["name", "phone", "whatsapp", "alt_phone", "is_active"]);
  const duplicate = findDuplicate(contacts, { id: contact?.id, name, numbers: [phone, whatsapp, altPhone] });

  const pickPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const blob = await smallPhoto(file);
      setNewPhoto({ blob, url: URL.createObjectURL(blob) });
    } catch {
      toast.error("This photo can't be opened. Choose a JPG, PNG or WebP photo.");
    }
  };

  const save = async (values: ContactFormValues) => {
    if (duplicate?.exact) return toast.error(`${duplicate.contact.name} is already saved with this number`);
    const files = supabase.storage.from(CONTACT_PHOTOS);
    const oldPath = contact?.photo_path ?? null;
    let photoPath = photoRemoved ? null : oldPath;
    if (newPhoto) {
      photoPath = `${Date.now()}-${crypto.randomUUID()}.jpg`;
      const { error } = await files.upload(photoPath, newPhoto.blob, { contentType: "image/jpeg" });
      if (error) return toast.error("The photo couldn't be uploaded, so nothing was saved. Try again.");
    }
    const row = {
      ...values,
      whatsapp: values.whatsapp || null,
      alt_phone: values.alt_phone || null,
      company: values.company || null,
      address: values.address || null,
      description: values.description || null,
      availability: values.availability || null,
      notes: values.notes || null,
      photo_path: photoPath,
    };
    // Asking for the row back shows whether a permission blocked the change.
    const { data, error } = contact
      ? await supabase.from("service_contacts").update(row).eq("id", contact.id).select("id")
      : await supabase.from("service_contacts").insert(row).select("id");
    if (error || !data?.length) {
      if (newPhoto && photoPath && error?.code) void files.remove([photoPath]);
      if (error?.code === "23505") return toast.error("This name is already saved with this number");
      if (error?.code === "23503") return toast.error("This category was deleted. Choose another one.");
      return toast.error(error?.message ?? "Nothing was saved. The contact was deleted, or you are not an admin.");
    }
    // The old photo is not used any more. If this fails, only a file is left behind.
    if (oldPath && oldPath !== photoPath) void files.remove([oldPath]);
    toast.success(contact ? "Contact updated" : "Contact added");
    onSaved();
  };

  const closedPartHasError = errors.alt_phone || errors.address || errors.availability || errors.notes;

  return (
    <Dialog open onClose={onClose} title={contact ? "Edit contact" : "Add contact"} className="max-w-xl">
      <form onSubmit={handleSubmit(save)} className="space-y-4">
        <div className="flex items-center gap-4">
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={pickPhoto} aria-label="Contact photo" />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            aria-label={shownPhoto ? "Change photo" : "Add photo or logo"}
            className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full bg-brand-50 text-brand-600 hover:bg-brand-100 dark:text-brand-400"
          >
            {shownPhoto ? <img src={shownPhoto} alt="" className="h-full w-full object-cover" /> : <ImagePlus className="h-6 w-6" />}
          </button>
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">Photo or logo</p>
            {shownPhoto ? (
              <button
                type="button"
                className="min-h-8 text-[13px] font-semibold text-red-600 dark:text-red-400"
                onClick={() => {
                  setNewPhoto(null);
                  setPhotoRemoved(true);
                }}
              >
                Remove photo
              </button>
            ) : (
              <p className="text-[13px] text-slate-500 dark:text-slate-400">Optional</p>
            )}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 sm:gap-3">
          <div>
            <Label htmlFor="contact-name">Name of person or business</Label>
            <Input id="contact-name" {...register("name")} maxLength={120} error={errors.name?.message} />
            <FieldError message={errors.name?.message} />
          </div>
          <div>
            <Label htmlFor="contact-category">Category</Label>
            <Select id="contact-category" {...register("category_id")} error={errors.category_id?.message}>
              <option value="">Choose a category</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <FieldError message={errors.category_id?.message} />
          </div>
          <div>
            <Label htmlFor="contact-phone">Phone number</Label>
            <Input id="contact-phone" type="tel" {...register("phone")} placeholder="98XXXXXXXX" error={errors.phone?.message} />
            <FieldError message={errors.phone?.message} />
          </div>
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <Label htmlFor="contact-whatsapp">WhatsApp number</Label>
              {phone.trim() !== "" && whatsapp !== phone && (
                <button
                  type="button"
                  className="text-[13px] font-semibold text-brand-600 dark:text-brand-400"
                  onClick={() => setValue("whatsapp", phone, { shouldValidate: true, shouldDirty: true })}
                >
                  Same as phone
                </button>
              )}
            </div>
            <Input id="contact-whatsapp" type="tel" {...register("whatsapp")} placeholder="Optional" error={errors.whatsapp?.message} />
            <FieldError message={errors.whatsapp?.message} />
          </div>
        </div>

        {duplicate && (
          <div role="status" className="flex items-start gap-3 rounded-2xl bg-amber-50 p-4 text-sm text-amber-700">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
            <div className="min-w-0">
              <p className="break-words font-semibold">
                {duplicate.exact ? "This contact is already saved" : `This number is already saved for ${duplicate.contact.name}`}
                {!duplicate.contact.is_active && " (inactive)"}.
              </p>
              {!duplicate.exact && <p>You can still save, for example for two people in one shop.</p>}
              <button type="button" className="mt-1 min-h-8 font-semibold underline underline-offset-4" onClick={() => onOpenOther(duplicate.contact)}>
                Open the saved contact
              </button>
            </div>
          </div>
        )}

        <div>
          <Label htmlFor="contact-company">Company or shop name</Label>
          <Input id="contact-company" {...register("company")} maxLength={120} placeholder="Optional" error={errors.company?.message} />
          <FieldError message={errors.company?.message} />
        </div>
        <div>
          <Label htmlFor="contact-description">What they do</Label>
          <Textarea id="contact-description" {...register("description")} rows={2} maxLength={1000} placeholder="e.g. Fixes taps, pipes and water tanks" />
        </div>

        <MoreSection
          title="Address, hours, second number and notes"
          hint={[contact?.address, contact?.availability].filter(Boolean).join(" · ") || "Optional"}
          icon={FileText}
        >
          <div className="space-y-4">
            <div>
              <Label htmlFor="contact-alt">Second phone number</Label>
              <Input id="contact-alt" type="tel" {...register("alt_phone")} error={errors.alt_phone?.message} />
              <FieldError message={errors.alt_phone?.message} />
            </div>
            <div>
              <Label htmlFor="contact-address">Address or working area</Label>
              <Input id="contact-address" {...register("address")} maxLength={300} error={errors.address?.message} />
              <FieldError message={errors.address?.message} />
            </div>
            <div>
              <Label htmlFor="contact-hours">Working hours</Label>
              <Input id="contact-hours" {...register("availability")} maxLength={200} placeholder="e.g. Sunday to Friday, 9 am to 6 pm" error={errors.availability?.message} />
              <FieldError message={errors.availability?.message} />
            </div>
            <div>
              <Label htmlFor="contact-notes">Notes</Label>
              <Textarea id="contact-notes" {...register("notes")} rows={2} maxLength={2000} />
              <FieldError message={errors.notes?.message} />
            </div>
          </div>
        </MoreSection>
        {closedPartHasError && <FieldError message="Something in the closed part above needs fixing. Open it to see it." />}

        <ChoiceButtons
          legend="Status"
          options={{ active: "Active", inactive: "Inactive" }}
          value={isActive ? "active" : "inactive"}
          onChange={(v) => setValue("is_active", v === "active", { shouldDirty: true })}
        />

        <div className="flex justify-end gap-2 pt-2">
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
