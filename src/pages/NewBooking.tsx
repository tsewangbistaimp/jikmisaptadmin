import * as React from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { sendWhatsAppInvoice } from "@/lib/notifications/whatsappInvoice";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  UserCheck,
  Sparkles,
  Minus,
  Plus,
  X,
  PlusCircle,
  User,
  Phone,
  Globe,
  CreditCard,
  Users,
  BedDouble,
  CalendarDays,
  FileText,
  Wallet,
  CalendarCheck,
  IdCard,
  ImagePlus,
  Loader2,
  TrendingDown,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardDescription } from "@/components/ui/card";
import { Input, Label, Textarea, FieldError } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/useAuth";
import { useBookingPrice } from "@/hooks/useBookingPrice";
import { bookingFormSchema, type BookingFormValues } from "@/lib/schemas";
import { BOOKING_SOURCE_LABELS, PAYMENT_METHOD_LABELS, PRICING_METHOD_LABELS } from "@/lib/constants";
import { MAYBE_SAVED_MESSAGE, SAVE_TIMEOUT_MS, isUnconfirmed } from "@/lib/saving";
import { formatCurrency, formatDate, nightsBetween, todayISO, cn } from "@/lib/utils";
import { paymentStatusTone } from "@/lib/badge-tones";
import type { Guest, Room, Service } from "@/lib/database.types";

const FORM_ID = "new-booking-form";

const STEPS = [
  { name: "Stay", icon: CalendarDays, title: "Dates and room", description: "Choose the dates first, then a free room." },
  { name: "Guest", icon: User, title: "Guest details", description: "A phone number and a name are enough." },
  { name: "Extras", icon: Sparkles, title: "Extras and notes", description: "All optional. Continue if there are none." },
  { name: "Payment", icon: Wallet, title: "Check and pay", description: "Leave the advance at 0 if nothing is paid yet." },
] as const;
const STAY = 1;
const GUEST = 2;
const EXTRAS = 3;
const PAYMENT = 4;

/** The step is kept in the browser history, so the phone's Back button goes
 *  one step back instead of leaving the form. `pushed` is true when the
 *  history entry before this one is the step before it. */
interface StepState {
  bookingStep?: number;
  pushed?: boolean;
}

function IconField({
  icon: Icon,
  align = "center",
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  align?: "center" | "top";
  children: React.ReactElement<{ className?: string }>;
}) {
  return (
    <div className="relative">
      <Icon
        className={cn(
          "pointer-events-none absolute left-3 h-4 w-4 text-slate-400 dark:text-slate-500",
          align === "center" ? "top-1/2 -translate-y-1/2" : "top-3.5"
        )}
      />
      {React.cloneElement(children, {
        className: cn("pl-9", children.props.className),
      })}
    </div>
  );
}

/** A short list of choices as buttons, so nothing hides in a dropdown. */
function ChoiceButtons<T extends string>({
  legend,
  options,
  value,
  onChange,
  error,
  className,
}: {
  legend: string;
  options: Record<T, string>;
  value: T | undefined;
  onChange: (value: T) => void;
  error?: string;
  className?: string;
}) {
  return (
    <fieldset className={cn("min-w-0", className)}>
      <legend className="mb-1.5 text-[13px] font-semibold text-slate-700 dark:text-slate-300">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {(Object.entries(options) as [T, string][]).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={key === value}
            onClick={() => onChange(key)}
            className={cn(
              "h-11 rounded-full border px-4 text-sm font-semibold transition-colors",
              key === value
                ? "border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-navy-900"
                : "border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <FieldError message={error} />
    </fieldset>
  );
}

export default function NewBooking() {
  const navigate = useNavigate();
  const location = useLocation();
  const { profile } = useAuth();
  const [rooms, setRooms] = React.useState<Room[]>([]);
  const [services, setServices] = React.useState<Service[]>([]);
  const [addOnQty, setAddOnQty] = React.useState<Record<string, number>>({});
  const [customItems, setCustomItems] = React.useState<{ id: string; name: string; price: number; quantity: number }[]>([]);
  const [addingCustom, setAddingCustom] = React.useState(false);
  const [customName, setCustomName] = React.useState("");
  const [customPrice, setCustomPrice] = React.useState("");
  const [customQty, setCustomQty] = React.useState("1");
  const [matchingGuest, setMatchingGuest] = React.useState<Guest | null>(null);
  const [usingExistingGuest, setUsingExistingGuest] = React.useState(false);
  const [bookedRoomIds, setBookedRoomIds] = React.useState<Set<string>>(new Set());
  const [pendingRoomIds, setPendingRoomIds] = React.useState<Set<string>>(new Set());
  const [checkingAvailability, setCheckingAvailability] = React.useState(false);
  const [idDocPath, setIdDocPath] = React.useState<string | null>(null);
  const [idDocPreviewUrl, setIdDocPreviewUrl] = React.useState<string | null>(null);
  const [idDocUploading, setIdDocUploading] = React.useState(false);
  const idFileInputRef = React.useRef<HTMLInputElement>(null);
  // After Continue found a mistake, messages update while staff type.
  const [showIdDetails, setShowIdDetails] = React.useState(false);
  const [stepTried, setStepTried] = React.useState(false);
  // The booking is saved and the form is about to close.
  const [saved, setSaved] = React.useState(false);
  const roomsRef = React.useRef<HTMLFieldSetElement>(null);
  const pageRef = React.useRef<HTMLDivElement>(null);
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const shownStep = React.useRef(STAY);
  const movedAt = React.useRef(0);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    control,
    reset,
    trigger,
    formState: { errors, isSubmitting },
  } = useForm<BookingFormValues>({
    resolver: zodResolver(bookingFormSchema),
    mode: stepTried ? "onChange" : "onSubmit",
    defaultValues: {
      room_id: "",
      guest_count: 1,
      check_in: todayISO(),
      booking_source: "walk_in",
      total_amount: 0,
      advance_paid: 0,
      whatsapp_consent: false,
    },
  });

  React.useEffect(() => {
    supabase
      .from("rooms")
      .select("*")
      .order("room_number")
      .then(({ data, error }) => {
        if (error) toast.error("Couldn't load rooms: " + error.message);
        setRooms((data as Room[]) ?? []);
      });
    supabase
      .from("services")
      .select("*")
      .eq("status", "active")
      .order("name")
      .then(({ data, error }) => {
        if (error) toast.error("Couldn't load services: " + error.message);
        setServices((data as Service[]) ?? []);
      });
  }, []);

  const phone = watch("phone");
  const fullName = watch("full_name");
  const checkIn = watch("check_in");
  const checkOut = watch("check_out");
  const roomId = watch("room_id");
  const guestCount = Number(watch("guest_count")) || 1;
  const totalAmount = Number(watch("total_amount")) || 0;
  const advancePaid = Number(watch("advance_paid")) || 0;

  const bookingSource = watch("booking_source");
  const nationality = watch("nationality");
  const passportNumber = watch("passport_number");
  const idDetailsAdded = [nationality?.trim(), passportNumber?.trim() && "ID number added", idDocPath && "Photo attached"].filter(Boolean).join(" · ");

  const nights = nightsBetween(checkIn, checkOut);
  const selectedRoom = rooms.find((r) => r.id === roomId);
  const servicesTotal = services.reduce((sum, s) => sum + s.price * (addOnQty[s.id] ?? 0), 0);
  const customTotal = customItems.reduce((sum, c) => sum + c.price * c.quantity, 0);
  const addOnsTotal = servicesTotal + customTotal;
  const grandTotal = totalAmount + addOnsTotal;
  const remaining = Math.max(grandTotal - advancePaid, 0);
  const paymentStatus = advancePaid <= 0 ? "unpaid" : advancePaid >= grandTotal && grandTotal > 0 ? "paid" : "partial";

  const setQty = (serviceId: string, qty: number) => {
    setAddOnQty((prev) => ({ ...prev, [serviceId]: Math.max(0, qty) }));
  };

  const addCustomItem = () => {
    const name = customName.trim();
    const price = Number(customPrice);
    const qty = Math.max(1, Math.floor(Number(customQty)) || 1);
    if (!name) {
      toast.error("Enter a name for the item");
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      toast.error("Enter a valid price");
      return;
    }
    setCustomItems((prev) => [...prev, { id: crypto.randomUUID(), name, price, quantity: qty }]);
    setCustomName("");
    setCustomPrice("");
    setCustomQty("1");
    setAddingCustom(false);
  };

  const removeCustomItem = (id: string) => {
    setCustomItems((prev) => prev.filter((c) => c.id !== id));
  };

  // Look up existing guest by phone as the receptionist types
  React.useEffect(() => {
    const p = phone?.trim();
    if (!p || p.length < 7) {
      setMatchingGuest(null);
      return;
    }
    const t = setTimeout(async () => {
      const { data } = await supabase.from("guests").select("*").eq("phone", p).limit(1).maybeSingle();
      setMatchingGuest((data as Guest) ?? null);
      if ((data as Guest | null)?.whatsapp_consent) setValue("whatsapp_consent", true);
    }, 350);
    return () => clearTimeout(t);
  }, [phone]);

  // Auto-fill price from the shared calculate_booking_price() engine — daily
  // rate × nights normally, or the room type's flat monthly apartment rate
  // once the stay reaches the configured long-stay threshold (30 nights by
  // default). This is the exact same pricing rule the guest website uses;
  // the field stays editable below in case staff need to override it.
  const { quote: priceQuote, loading: priceLoading, failed: priceFailed, retry: retryPrice } = useBookingPrice(roomId, checkIn, checkOut);
  React.useEffect(() => {
    if (priceQuote) {
      setValue("total_amount", priceQuote.total_amount);
    }
  }, [priceQuote, setValue]);

  // Room availability is calculated live from actual booking dates — a room
  // is unavailable if another confirmed/checked-in booking overlaps the
  // selected check-in/check-out range, OR if a guest submitted an online
  // booking request for the same room/dates that's still pending_approval.
  // This mirrors the exact same rule the guest website enforces (see
  // jikmis-website's create_public_booking() pending-approval guard) — a
  // room reception can see as "free" must be the same room the website
  // considers "free", otherwise staff could create a confirmed booking on
  // top of a pending online request. We deliberately do NOT rely on a static
  // "occupied" flag on the room, since that can get stuck and block future
  // dates even after a guest has checked out.
  React.useEffect(() => {
    if (!checkIn || !checkOut || new Date(checkOut) <= new Date(checkIn)) {
      setBookedRoomIds(new Set());
      setPendingRoomIds(new Set());
      return;
    }
    let cancelled = false;
    setCheckingAvailability(true);
    supabase
      .from("bookings")
      .select("room_id, booking_status")
      .in("booking_status", ["confirmed", "checked_in", "pending_approval"])
      .lt("check_in", checkOut)
      .gt("check_out", checkIn)
      .then(({ data, error }) => {
        if (cancelled) return;
        // A failed query here must not silently show every room as free —
        // that would let a receptionist double-book on top of an existing
        // booking this check couldn't see.
        if (error) toast.error("Couldn't verify room availability: " + error.message);
        const rows = (data ?? []) as { room_id: string; booking_status: string }[];
        setBookedRoomIds(new Set(rows.filter((b) => b.booking_status !== "pending_approval").map((b) => b.room_id)));
        setPendingRoomIds(new Set(rows.filter((b) => b.booking_status === "pending_approval").map((b) => b.room_id)));
        setCheckingAvailability(false);
      });
    return () => {
      cancelled = true;
    };
  }, [checkIn, checkOut]);

  // If the currently selected room becomes genuinely unavailable (another
  // confirmed/checked-in booking now overlaps) because the dates changed,
  // clear the selection so staff can't accidentally submit a conflicting
  // booking. A pending online request does NOT clear the selection — per
  // the "pending bookings must never block dates" rule (matching the guest
  // website's own behavior), reception can still book the room; they just
  // see a heads-up that an online request is also pending for it.
  React.useEffect(() => {
    if (roomId && bookedRoomIds.has(roomId)) {
      setValue("room_id", "");
      toast.error("That room is no longer available for the selected dates — please choose another.");
    } else if (roomId && pendingRoomIds.has(roomId)) {
      toast.warning("Heads up: there's also a pending online request for this room and these dates. Confirming this booking won't auto-reject it — review it from Online Bookings.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookedRoomIds, pendingRoomIds]);

  const applyExistingGuest = async () => {
    if (!matchingGuest) return;
    setValue("full_name", matchingGuest.full_name);
    setValue("nationality", matchingGuest.nationality ?? "");
    setValue("passport_number", matchingGuest.passport_number ?? "");
    setUsingExistingGuest(true);
    setShowIdDetails(true);
    setIdDocPath(matchingGuest.id_document_path ?? null);
    if (matchingGuest.id_document_path) {
      const { data } = await supabase.storage
        .from("guest-documents")
        .createSignedUrl(matchingGuest.id_document_path, 3600);
      setIdDocPreviewUrl(data?.signedUrl ?? null);
    } else {
      setIdDocPreviewUrl(null);
    }
    toast.success("Loaded existing guest details");
  };

  const handleIdDocChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Please choose an image file");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast.error("Image must be smaller than 8MB");
      return;
    }
    setIdDocUploading(true);
    const ext = file.name.split(".").pop() || "jpg";
    const path = `${Date.now()}-${crypto.randomUUID()}.${ext}`;
    const { error } = await supabase.storage.from("guest-documents").upload(path, file);
    setIdDocUploading(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    setIdDocPath(path);
    setIdDocPreviewUrl(URL.createObjectURL(file));
  };

  const onSubmit = async (values: BookingFormValues) => {
    if (values.advance_paid > grandTotal) {
      toast.error("Advance paid can't exceed the total amount (room + add-ons)");
      return;
    }

    // Defense in depth: re-check availability right before submitting, in
    // case another booking was created for this room/date range while this
    // form was open. The database's exclusion constraint is the ultimate
    // safety net (caught below), but this gives a faster, clearer error.
    // Only a confirmed/checked-in overlap actually blocks the submission —
    // a pending online request never blocks a room (same rule the guest
    // website's create_public_booking() enforces), so it only surfaces as a
    // heads-up, not a hard stop.
    const { data: conflicting } = await supabase
      .from("bookings")
      .select("id, booking_status")
      .eq("room_id", values.room_id)
      .in("booking_status", ["confirmed", "checked_in", "pending_approval"])
      .lt("check_in", values.check_out)
      .gt("check_out", values.check_in)
      .limit(5);
    const confirmedConflict = conflicting?.find((c) => c.booking_status !== "pending_approval");
    if (confirmedConflict) {
      toast.error("This room was just booked for an overlapping date range. Please pick another room or dates.");
      return;
    }
    const hasPendingConflict = conflicting?.some((c) => c.booking_status === "pending_approval");
    if (hasPendingConflict) {
      toast.warning("There's also a pending online request for this room and these dates — this booking will still be confirmed. Review the online request separately.");
    }

    try {
      // 1. Reuse or create guest
      let guestId = usingExistingGuest && matchingGuest ? matchingGuest.id : null;

      if (guestId && idDocPath && idDocPath !== (matchingGuest?.id_document_path ?? null)) {
        await supabase.from("guests").update({ id_document_path: idDocPath }).eq("id", guestId);
      }
      if (guestId && !!values.whatsapp_consent !== (matchingGuest?.whatsapp_consent ?? false)) {
        await supabase.from("guests").update({ whatsapp_consent: !!values.whatsapp_consent }).eq("id", guestId);
      }

      if (!guestId) {
        const { data: existing } = await supabase
          .from("guests")
          .select("id")
          .eq("phone", values.phone)
          .limit(1)
          .maybeSingle();

        if (existing) {
          guestId = existing.id;
          await supabase
            .from("guests")
            .update({
              full_name: values.full_name,
              nationality: values.nationality || null,
              passport_number: values.passport_number || null,
              guest_count: values.guest_count,
              ...(idDocPath ? { id_document_path: idDocPath } : {}),
              whatsapp_consent: !!values.whatsapp_consent,
            })
            .eq("id", existing.id);
        } else {
          const { data: newGuest, error: guestError } = await supabase
            .from("guests")
            .insert({
              full_name: values.full_name,
              phone: values.phone,
              nationality: values.nationality || null,
              passport_number: values.passport_number || null,
              guest_count: values.guest_count,
              id_document_path: idDocPath,
              whatsapp_consent: !!values.whatsapp_consent,
            })
            .select("id")
            .single();
          if (guestError) throw guestError;
          guestId = newGuest.id;
        }
      }

      // 2. Create booking
      const { data: booking, error: bookingError } = await supabase
        .from("bookings")
        .insert({
          guest_id: guestId,
          room_id: values.room_id,
          guest_count: values.guest_count,
          check_in: values.check_in,
          check_out: values.check_out,
          total_amount: grandTotal,
          // The booking always starts unpaid. If there is an advance, it is
          // recorded in step 4 by record_payment(), which updates
          // advance_paid and payment_status on the server.
          advance_paid: 0,
          booking_source: values.booking_source,
          payment_method: values.payment_method || null,
          payment_status: "unpaid",
          notes: values.notes || null,
          created_by: profile?.id ?? null,
        })
        .select("id, booking_number")
        .single();

      if (bookingError) {
        if (bookingError.message?.toLowerCase().includes("overlap") || bookingError.code === "23P01") {
          throw new Error("This room is already booked for the selected dates.");
        }
        throw bookingError;
      }

      // 3. Attach any selected add-on services + manually added custom items
      const selectedAddOns = [
        ...services
          .filter((s) => (addOnQty[s.id] ?? 0) > 0)
          .map((s) => ({
            booking_id: booking.id,
            service_id: s.id,
            name: s.name,
            unit_price: s.price,
            quantity: addOnQty[s.id],
          })),
        ...customItems.map((c) => ({
          booking_id: booking.id,
          service_id: null,
          name: c.name,
          unit_price: c.price,
          quantity: c.quantity,
        })),
      ];
      if (selectedAddOns.length > 0) {
        const { error: addOnError } = await supabase.from("booking_services").insert(selectedAddOns);
        if (addOnError) throw addOnError;
      }

      // 4. Record the advance payment through record_payment(), the same
      //    database function used by Record Payment and Checkout. It locks
      //    the booking, checks the amount against the balance, saves the
      //    transaction and updates advance_paid/payment_status in one step.
      if (values.advance_paid > 0 && values.payment_method) {
        const payment = await supabase.rpc("record_payment", {
          p_booking_id: booking.id,
          p_amount: values.advance_paid,
          p_payment_method: values.payment_method,
          p_notes: "Advance payment at booking",
        }).abortSignal(AbortSignal.timeout(SAVE_TIMEOUT_MS));
        if (isUnconfirmed(payment)) {
          // Open the booking, so staff see whether the payment is there.
          toast.warning(`Booking ${booking.booking_number} was saved, but we lost the connection during the advance payment. ${MAYBE_SAVED_MESSAGE}`, { duration: 15000 });
          navigate(`/bookings?highlight=${booking.id}`);
          return;
        }
        if (payment.error) {
          // The booking itself is saved; only the payment failed. Say so
          // clearly and send staff to the bookings list to record it.
          toast.error(
            `Booking ${booking.booking_number} was saved, but the advance payment was not recorded: ${payment.error.message}. Use Record Payment on the booking to add it.`
          );
          navigate("/bookings");
          return;
        }
      }

      // Room occupancy is calculated from booking dates, not a manual
      // status flag — no need to mutate rooms.status here at all.

      toast.success(`Booking ${booking.booking_number} saved`);

      // 5. WhatsApp confirmation with the PDF invoice. Runs in the
      //    background after everything above is saved, so a WhatsApp
      //    problem can never undo or block the booking.
      if (values.whatsapp_consent) {
        const bookingNumber = booking.booking_number;
        void sendWhatsAppInvoice(booking.id, "booking_confirmation").then((result) => {
          if (result.ok) toast.success(`WhatsApp confirmation sent for ${bookingNumber}`);
          else if (result.status !== "duplicate") toast.warning(`Booking ${bookingNumber} saved. WhatsApp not sent: ${result.message}`);
        });
      }

      setSaved(true);
      reset();
      setAddOnQty({});
      setCustomItems([]);
      setIdDocPath(null);
      setIdDocPreviewUrl(null);
      setUsingExistingGuest(false);
      navigate("/bookings");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save booking");
    }
  };

  // ---- steps ----
  const datesValid = !!checkIn && !!checkOut && checkOut > checkIn;
  const checkOutError = errors.check_out?.message ?? (checkIn && checkOut && !datesValid ? "Check-out must be after check-in" : undefined);
  const stayReady = datesValid && !!roomId;
  const guestReady =
    !idDocUploading &&
    bookingFormSchema.shape.full_name.safeParse(fullName).success &&
    bookingFormSchema.shape.phone.safeParse(phone).success;

  const stepState = (location.state ?? {}) as StepState;
  const furthest = !stayReady ? STAY : !guestReady ? GUEST : PAYMENT;
  const step = saved ? PAYMENT : Math.min(Math.max(stepState.bookingStep ?? STAY, STAY), furthest);

  const goTo = React.useCallback(
    (bookingStep: number, how: "push" | "replace") => {
      movedAt.current = Date.now();
      const state: StepState = { bookingStep, pushed: how === "push" };
      navigate("/bookings/new", { state, replace: how === "replace" });
    },
    [navigate]
  );

  // Back, Continue and Create Booking keep the same place on every step, so
  // the second tap of a double tap must not skip a step, leave the form or
  // create the booking.
  const justMoved = () => Date.now() - movedAt.current < 500;

  const goBack = () => {
    if (justMoved()) return;
    movedAt.current = Date.now();
    if (stepState.pushed && stepState.bookingStep === step) navigate(-1);
    else goTo(step - 1, "replace");
  };

  // The history can ask for a step that isn't possible any more (the page was
  // refreshed, or the room was taken). Forget it, or the form would jump ahead
  // by itself as soon as the missing fields are filled in.
  React.useEffect(() => {
    if (!saved && (stepState.bookingStep ?? STAY) > step) goTo(step, "replace");
  }, [saved, stepState.bookingStep, step, goTo]);

  // A new step starts at the top of the page. This is a layout effect so the
  // time is set before anyone can tap the new step's button.
  React.useLayoutEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    movedAt.current = Date.now();
    setStepTried(false);
    headingRef.current?.focus({ preventScroll: true });
    pageRef.current?.closest("main")?.scrollTo({ top: 0 });
  }, [step]);

  const handleStep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (justMoved()) return;
    if (step === PAYMENT) {
      if (!priceLoading) await handleSubmit(onSubmit)(e);
      return;
    }
    setStepTried(true);
    if (step === STAY) {
      const ok = await trigger(["check_in", "check_out", "room_id"], { shouldFocus: true });
      if (!ok || !stayReady) {
        if (datesValid && !roomId) roomsRef.current?.scrollIntoView({ block: "center" });
        return;
      }
      if (checkingAvailability) {
        toast.info("Still checking which rooms are free. Try again in a moment.", { id: "checking-rooms" });
        return;
      }
    } else if (step === GUEST) {
      const ok = await trigger(["phone", "full_name"], { shouldFocus: true });
      if (!ok || !guestReady) return;
    } else if (addingCustom && (customName.trim() || customPrice)) {
      toast.error("Tap Add Item to keep your custom item, or Cancel to remove it.", { id: "custom-item" });
      return;
    }
    // Checked again: two taps can both be waiting for the checks above.
    if (!justMoved()) goTo(step + 1, "push");
  };

  const stepButtons = (
    <>
      {step > STAY && (
        <Button type="button" variant="outline" onClick={goBack} disabled={isSubmitting}>
          <ArrowLeft className="h-4 w-4" /> Back
        </Button>
      )}
      {step < PAYMENT ? (
        <Button type="submit" form={FORM_ID} className="flex-1 md:min-w-44 md:flex-none" loading={step === GUEST && idDocUploading}>
          Continue <ArrowRight className="h-4 w-4" />
        </Button>
      ) : (
        <Button type="submit" form={FORM_ID} className="flex-1 md:min-w-44 md:flex-none" loading={isSubmitting} disabled={priceLoading}>
          <CalendarCheck className="h-4 w-4" /> Create Booking
        </Button>
      )}
    </>
  );

  return (
    <div ref={pageRef} className="mx-auto max-w-6xl space-y-5 md:space-y-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-[28px] leading-tight tracking-[-0.035em] md:text-[34px] font-semibold text-slate-900 dark:text-slate-100">New Booking</h1>
        <Button type="button" variant="ghost" size="sm" onClick={() => navigate("/bookings")} disabled={isSubmitting}>
          Cancel
        </Button>
      </div>

      <ol aria-label="Booking steps" className="grid grid-cols-4 gap-2 sm:gap-2.5">
        {STEPS.map(({ name, icon: Icon }, i) => {
          const n = i + 1;
          const done = n < step;
          return (
            <li key={name} aria-current={n === step ? "step" : undefined}>
              <button
                type="button"
                // A finished step can be opened again; later steps only through Continue.
                disabled={!done || isSubmitting}
                onClick={() => goTo(n, "replace")}
                className={cn(
                  "flex h-20 w-full flex-col items-center justify-center gap-1.5 rounded-2xl transition-colors md:h-14 md:flex-row md:gap-2.5",
                  n === step
                    ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-navy-900"
                    : "bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100",
                  done && "hover:bg-slate-100 dark:hover:bg-slate-800"
                )}
              >
                {done ? <CheckCircle2 className="h-6 w-6 text-green-500" aria-hidden /> : <Icon className="h-6 w-6" aria-hidden />}
                <span className="text-[13px] font-semibold">
                  {name}
                  {done && <span className="sr-only"> (done)</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <form id={FORM_ID} onSubmit={handleStep} className="space-y-6 lg:col-span-2">
          <Card key={step}>
            <CardHeader>
              <h2 ref={headingRef} tabIndex={-1} className="text-[22px] font-bold leading-tight tracking-[-0.02em] text-slate-900 outline-none dark:text-slate-100">
                <span className="sr-only">
                  Step {step} of {STEPS.length}:{" "}
                </span>
                {STEPS[step - 1].title}
              </h2>
              <CardDescription>{STEPS[step - 1].description}</CardDescription>
            </CardHeader>

            {step === STAY && (
              <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="check_in">Check-in Date</Label>
                  <IconField icon={CalendarDays}>
                    <Input id="check_in" type="date" {...register("check_in")} error={errors.check_in?.message} />
                  </IconField>
                  <FieldError message={errors.check_in?.message} />
                </div>
                <div>
                  <Label htmlFor="check_out">Check-out Date</Label>
                  <IconField icon={CalendarDays}>
                    <Input id="check_out" type="date" {...register("check_out")} error={checkOutError} />
                  </IconField>
                  <FieldError message={checkOutError} />
                </div>

                <fieldset ref={roomsRef} className="min-w-0 sm:col-span-2">
                  <legend className="mb-1.5 text-[13px] font-semibold text-slate-700 dark:text-slate-300">Room</legend>
                  <p className="mb-2.5 text-xs text-slate-500 dark:text-slate-400">
                    {!datesValid
                      ? "Pick check-in and check-out dates to see which rooms are free."
                      : checkingAvailability
                        ? "Checking which rooms are free…"
                        : `Availability for ${formatDate(checkIn)} – ${formatDate(checkOut)}.`}
                  </p>
                  <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3">
                    {rooms.map((r) => {
                      const isMaintenance = r.status === "maintenance";
                      const isBooked = bookedRoomIds.has(r.id);
                      // A pending online request doesn't block the room. It is
                      // only labeled, so staff see there's a competing request.
                      const isPending = pendingRoomIds.has(r.id);
                      const unavailable = isMaintenance || isBooked;
                      const selected = r.id === roomId;
                      return (
                        <label
                          key={r.id}
                          className={cn(
                            "relative flex flex-col overflow-hidden rounded-2xl border transition-colors has-focus-visible:ring-2 has-focus-visible:ring-brand-600 has-focus-visible:ring-offset-2 dark:has-focus-visible:ring-offset-slate-900",
                            selected
                              ? "border-brand-600 bg-brand-50 inset-ring-1 inset-ring-brand-600 dark:border-brand-400 dark:inset-ring-brand-400"
                              : "border-slate-200 dark:border-slate-700",
                            unavailable ? "cursor-not-allowed opacity-50" : "cursor-pointer",
                            !unavailable && !selected && "hover:bg-slate-50 dark:hover:bg-slate-800"
                          )}
                        >
                          <input
                            type="radio"
                            name="room_id"
                            value={r.id}
                            checked={selected}
                            disabled={unavailable}
                            onChange={() => setValue("room_id", r.id, { shouldValidate: true })}
                            className="sr-only"
                          />
                          {r.image_url && <img src={r.image_url} alt="" loading="lazy" className="h-20 w-full object-cover" />}
                          {selected && <CheckCircle2 className="absolute right-2.5 top-2.5 h-6 w-6 rounded-full bg-white text-brand-600 dark:bg-slate-900 dark:text-brand-400" aria-hidden />}
                          <span className="flex flex-1 flex-col p-3">
                            <span className="text-lg font-bold leading-tight tracking-[-0.02em] text-slate-900 dark:text-slate-100">{r.room_number}</span>
                            <span className="text-[13px] text-slate-500 dark:text-slate-400">{r.room_type}</span>
                            <span className="mt-1.5 text-[13px] font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(r.price)}/night</span>
                            {(unavailable || isPending) && (
                              <span className={cn("mt-1 text-xs font-semibold", unavailable ? "text-slate-600 dark:text-slate-300" : "text-amber-700")}>
                                {isMaintenance ? "Under maintenance" : isBooked ? "Booked for these dates" : "Pending online request"}
                              </span>
                            )}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  <FieldError message={errors.room_id?.message} />
                </fieldset>

                <div>
                  <Label htmlFor="guest_count">Number of Guests</Label>
                  <div className="flex h-14 items-center gap-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 md:h-12">
                    <Users className="h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
                    <span className="flex-1 text-sm font-medium text-slate-700 dark:text-slate-300">{guestCount}</span>
                    <button
                      type="button"
                      aria-label="Decrease guests"
                      onClick={() => setValue("guest_count", Math.max(1, guestCount - 1))}
                      className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Increase guests"
                      onClick={() => setValue("guest_count", guestCount + 1)}
                      className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <input type="hidden" {...register("guest_count", { valueAsNumber: true })} />
                  <FieldError message={errors.guest_count?.message} />
                </div>

                {datesValid && (
                  <div>
                    <p className="mb-1.5 text-[13px] font-semibold text-slate-700 dark:text-slate-300">
                      {nights} night{nights === 1 ? "" : "s"}
                    </p>
                    <div className="flex h-14 items-center justify-between rounded-2xl bg-slate-50 px-4 md:h-12 dark:bg-slate-800">
                      <span className="text-sm text-slate-500 dark:text-slate-400">Room price</span>
                      <span className="text-base font-semibold text-slate-900 dark:text-slate-100">
                        {!roomId ? "Choose a room" : priceLoading ? "…" : priceFailed ? "—" : formatCurrency(totalAmount)}
                      </span>
                    </div>
                  </div>
                )}
              </CardContent>
            )}

            {step === GUEST && (
              <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Label htmlFor="phone">Phone Number</Label>
                  <IconField icon={Phone}>
                    <Input id="phone" type="tel" {...register("phone")} placeholder="98XXXXXXXX" error={errors.phone?.message} />
                  </IconField>
                  <FieldError message={errors.phone?.message} />
                  {matchingGuest && !usingExistingGuest && (
                    <button
                      type="button"
                      onClick={applyExistingGuest}
                      className="mt-2 flex items-center gap-1.5 rounded-lg bg-brand-50 px-2.5 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-100"
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      Found existing guest "{matchingGuest.full_name}" — click to reuse their details
                    </button>
                  )}
                  <label className="mt-2 flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      {...register("whatsapp_consent")}
                      className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-brand-600 dark:text-brand-400 focus:ring-brand-400"
                    />
                    Guest agrees to receive booking updates on WhatsApp
                  </label>
                </div>

                <div className="sm:col-span-2">
                  <Label htmlFor="full_name">Full Name</Label>
                  <IconField icon={User}>
                    <Input id="full_name" {...register("full_name")} placeholder="Enter guest full name" error={errors.full_name?.message} />
                  </IconField>
                  <FieldError message={errors.full_name?.message} />
                </div>

                <ChoiceButtons
                  className="sm:col-span-2"
                  legend="Booking Source"
                  options={BOOKING_SOURCE_LABELS}
                  value={bookingSource}
                  onChange={(value) => setValue("booking_source", value)}
                />

                <div className="rounded-2xl border border-slate-200 sm:col-span-2 dark:border-slate-700">
                  <button
                    type="button"
                    aria-expanded={showIdDetails}
                    onClick={() => setShowIdDetails((v) => !v)}
                    className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <IdCard className="h-5 w-5 shrink-0 text-slate-500 dark:text-slate-400" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">ID, photo and nationality</span>
                      <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{idDetailsAdded || "Optional"}</span>
                    </span>
                    <ChevronDown className={cn("h-5 w-5 shrink-0 text-slate-500 transition-transform dark:text-slate-400", showIdDetails && "rotate-180")} />
                  </button>
                  {showIdDetails && (
                    <div className="grid grid-cols-1 gap-4 p-4 pt-2 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="nationality">Nationality</Label>
                      <IconField icon={Globe}>
                        <Input id="nationality" {...register("nationality")} placeholder="e.g. Nepali" />
                      </IconField>
                    </div>

                    <div>
                      <Label htmlFor="passport_number">Passport / ID Number</Label>
                      <IconField icon={CreditCard}>
                        <Input id="passport_number" {...register("passport_number")} placeholder="Enter passport or ID number" />
                      </IconField>
                    </div>

                    <div className="sm:col-span-2">
                      <Label>Guest ID Photo</Label>
                      <input ref={idFileInputRef} type="file" accept="image/*" className="hidden" onChange={handleIdDocChange} />
                      {idDocPreviewUrl ? (
                        <div className="relative flex flex-col items-center gap-3 rounded-2xl border-2 border-brand-200 bg-brand-50/50 p-5 sm:flex-row">
                          <img src={idDocPreviewUrl} alt="Guest ID preview" className="h-32 w-32 shrink-0 rounded-xl object-cover ring-1 ring-brand-200 sm:h-28 sm:w-28" />
                          <div className="flex-1 text-center sm:text-left">
                            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">Photo attached</p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">This will be saved to the guest's record.</p>
                            <div className="mt-2 flex justify-center gap-3 sm:justify-start">
                              <button
                                type="button"
                                onClick={() => idFileInputRef.current?.click()}
                                className="text-sm font-medium text-brand-600 dark:text-brand-400 hover:text-brand-700"
                              >
                                Replace photo
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setIdDocPath(null);
                                  setIdDocPreviewUrl(null);
                                }}
                                className="text-sm font-medium text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300"
                              >
                                Remove
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => idFileInputRef.current?.click()}
                          disabled={idDocUploading}
                          className="flex h-28 w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-brand-200 bg-brand-50/40 text-brand-600 dark:text-brand-400 transition-colors hover:border-brand-300 hover:bg-brand-50"
                        >
                          {idDocUploading ? (
                            <Loader2 className="h-8 w-8 animate-spin" />
                          ) : (
                            <ImagePlus className="h-8 w-8" />
                          )}
                          <span className="text-base font-semibold">
                            {idDocUploading ? "Uploading…" : "Take a photo or upload guest ID"}
                          </span>
                          <span className="text-xs text-brand-600 dark:text-brand-400">Passport, citizenship card, or driver's license</span>
                        </button>
                      )}
                      <p className="mt-1.5 flex items-center gap-1 text-xs text-slate-400 dark:text-slate-500">
                        <IdCard className="h-3 w-3" /> Only staff can view this photo — it's never public.
                      </p>
                    </div>
                    </div>
                  )}
                </div>
              </CardContent>
            )}

            {step === EXTRAS && (
              <CardContent className="space-y-2">
                {services.map((s) => {
                  const qty = addOnQty[s.id] ?? 0;
                  return (
                    <div
                      key={s.id}
                      className={cn(
                        "flex items-center justify-between rounded-xl border px-3 py-2.5 transition-colors",
                        qty > 0 ? "border-brand-200 bg-brand-50" : "border-slate-200 dark:border-slate-800"
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <Sparkles className={cn("h-4 w-4", qty > 0 ? "text-brand-600 dark:text-brand-400" : "text-slate-300 dark:text-slate-600")} />
                        <div>
                          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">{s.name}</p>
                          <p className="text-xs text-slate-400 dark:text-slate-500">{formatCurrency(s.price)} each</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setQty(s.id, qty - 1)}
                          disabled={qty === 0}
                          aria-label="Decrease quantity"
                          className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:bg-slate-100 md:h-7 md:w-7 dark:hover:bg-slate-800 disabled:opacity-30"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="w-5 text-center text-sm font-medium text-slate-700 dark:text-slate-300">{qty}</span>
                        <button
                          type="button"
                          onClick={() => setQty(s.id, qty + 1)}
                          aria-label="Increase quantity"
                          className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:bg-slate-100 md:h-7 md:w-7 dark:hover:bg-slate-800"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}

                {customItems.map((c) => (
                  <div key={c.id} className="flex items-center justify-between rounded-xl border border-brand-200 bg-brand-50 px-3 py-2.5">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-brand-600 dark:text-brand-400" />
                      <div>
                        <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                          {c.name} {c.quantity > 1 ? `× ${c.quantity}` : ""}
                        </p>
                        <p className="text-xs text-slate-400 dark:text-slate-500">
                          {formatCurrency(c.price)} each · custom item
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-slate-700 dark:text-slate-300">{formatCurrency(c.price * c.quantity)}</span>
                      <button
                        type="button"
                        onClick={() => removeCustomItem(c.id)}
                        aria-label="Remove item"
                        className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:bg-red-50 md:h-7 md:w-7 dark:hover:bg-red-500/10 hover:text-red-500 dark:hover:text-red-400"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}

                {addingCustom ? (
                  <div className="space-y-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-3">
                    <div
                      className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_auto_auto]"
                      onKeyDown={(e) => {
                        // Enter adds the item instead of going to the next step.
                        if (e.key !== "Enter") return;
                        e.preventDefault();
                        addCustomItem();
                      }}
                    >
                      <Input
                        placeholder="Item name (e.g. Extra towel)"
                        value={customName}
                        onChange={(e) => setCustomName(e.target.value)}
                        className="sm:col-span-1 col-span-2"
                        autoFocus
                      />
                      <Input
                        type="number"
                        min={0}
                        placeholder="Price"
                        value={customPrice}
                        onChange={(e) => setCustomPrice(e.target.value)}
                        className="sm:w-28"
                      />
                      <Input
                        type="number"
                        min={1}
                        placeholder="Qty"
                        value={customQty}
                        onChange={(e) => setCustomQty(e.target.value)}
                        className="sm:w-20"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button type="button" size="sm" variant="outline" onClick={() => setAddingCustom(false)}>
                        Cancel
                      </Button>
                      <Button type="button" size="sm" onClick={addCustomItem}>
                        Add Item
                      </Button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAddingCustom(true)}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-3 py-2.5 text-sm font-medium text-slate-500 dark:text-slate-400 hover:border-brand-300 hover:text-brand-600 dark:hover:text-brand-400"
                  >
                    <PlusCircle className="h-4 w-4" />
                    Add custom item
                  </button>
                )}

                <div className="pt-3">
                  <Label htmlFor="notes">Special Notes (Optional)</Label>
                  <IconField icon={FileText} align="top">
                    <Textarea id="notes" {...register("notes")} placeholder="Any special requests or notes…" />
                  </IconField>
                </div>
              </CardContent>
            )}

            {step === PAYMENT && (
              <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {priceFailed && (
                  <div className="flex items-center justify-between gap-2 rounded-xl sm:col-span-2 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    <span>Couldn't load the price. Check the total yourself.</span>
                    <Button type="button" size="sm" variant="outline" onClick={retryPrice}>
                      Try again
                    </Button>
                  </div>
                )}

                <div>
                  <Label htmlFor="total_amount">Room Total</Label>
                  <IconField icon={Wallet}>
                    <Input id="total_amount" type="number" min={0} step="0.01" {...register("total_amount", { valueAsNumber: true })} error={errors.total_amount?.message} />
                  </IconField>
                  <FieldError message={errors.total_amount?.message} />
                </div>
                <div>
                  <Label htmlFor="advance_paid">Advance Paid</Label>
                  <IconField icon={Wallet}>
                    <Input id="advance_paid" type="number" min={0} step="0.01" {...register("advance_paid", { valueAsNumber: true })} error={errors.advance_paid?.message} />
                  </IconField>
                  <FieldError message={errors.advance_paid?.message} />
                </div>

                <Controller
                  control={control}
                  name="payment_method"
                  render={({ field }) => (
                    <ChoiceButtons
                      className="sm:col-span-2"
                      legend="Payment Method"
                      options={PAYMENT_METHOD_LABELS}
                      value={field.value}
                      // Tapping the chosen method again clears it.
                      onChange={(value) => field.onChange(value === field.value ? undefined : value)}
                      error={errors.payment_method?.message}
                    />
                  )}
                />

                <div className="flex items-center justify-between gap-3 rounded-2xl bg-slate-50 px-4 py-3.5 sm:col-span-2 dark:bg-slate-800">
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">Remaining Balance</p>
                    <p className="text-xl font-bold tracking-[-0.02em] text-slate-900 dark:text-slate-100">{formatCurrency(remaining)}</p>
                  </div>
                  <Badge tone={paymentStatusTone(paymentStatus)} className="capitalize">
                    {paymentStatus}
                  </Badge>
                </div>
              </CardContent>
            )}
          </Card>

          <div className="hidden justify-end gap-3 md:flex">{stepButtons}</div>
        </form>

        {/* Booking summary: always beside the form on desktop, on the last
            step only on smaller screens. */}
        <div className={cn("lg:sticky lg:top-6 lg:col-span-1 lg:block lg:self-start", step !== PAYMENT && "hidden")}>
          <Card className="overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 p-5 pb-4">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">Booking Summary</p>
              </div>
            </div>

            {selectedRoom?.image_url && (
              <img src={selectedRoom.image_url} alt={`Room ${selectedRoom.room_number}`} className="mx-5 mt-4 hidden h-28 w-[calc(100%-2.5rem)] rounded-xl object-cover lg:block" />
            )}

            <div className="space-y-3 p-5 text-sm">
              {!selectedRoom && !datesValid && <p className="text-slate-500 dark:text-slate-400">Choose dates and a room. The details and price show here.</p>}
              {datesValid && (
                <SummaryRow icon={CalendarDays} label={`${nights} night${nights === 1 ? "" : "s"}`} value={`${formatDate(checkIn)} – ${formatDate(checkOut)}`} />
              )}
              {selectedRoom && <SummaryRow icon={BedDouble} label="Room" value={selectedRoom.room_type} badge={selectedRoom.room_number} />}
              {fullName && <SummaryRow icon={User} label={`${guestCount} guest${guestCount === 1 ? "" : "s"}`} value={fullName} />}

              {priceQuote && (
                <SummaryRow
                  icon={TrendingDown}
                  label="Pricing Method"
                  value={PRICING_METHOD_LABELS[priceQuote.pricing_method] ?? priceQuote.pricing_method}
                />
              )}

              {priceQuote?.pricing_method === "monthly" && (
                <div className="flex items-start gap-2 rounded-xl bg-emerald-50 px-3 py-2.5 text-xs text-emerald-700">
                  <TrendingDown className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    <span className="font-semibold">Long-Term Apartment Pricing Applied.</span> {nights} nights at the prorated
                    long-term rate of {formatCurrency(priceQuote.long_term_daily_rate ?? 0)}/night (monthly rate ÷ 30).
                  </span>
                </div>
              )}

              <div className="space-y-1.5 border-t border-slate-100 dark:border-slate-800 pt-3">
                {priceQuote && (
                  <>
                    <div className="flex items-center justify-between text-slate-400 dark:text-slate-500">
                      <span>Daily Rate</span>
                      <span>{formatCurrency(priceQuote.daily_rate)}/night</span>
                    </div>
                    {priceQuote.monthly_rate != null && (
                      <div className="flex items-center justify-between text-slate-400 dark:text-slate-500">
                        <span>Monthly Apartment Rate</span>
                        <span>{formatCurrency(priceQuote.monthly_rate)}</span>
                      </div>
                    )}
                    {priceQuote.long_term_daily_rate != null && (
                      <div className="flex items-center justify-between text-slate-400 dark:text-slate-500">
                        <span>Long-Term Daily Rate</span>
                        <span>{formatCurrency(priceQuote.long_term_daily_rate)}/night</span>
                      </div>
                    )}
                  </>
                )}
                <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                  <span>Room Charge</span>
                  <span>{formatCurrency(totalAmount)}</span>
                </div>
                <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                  <span>Extra Services</span>
                  <span>{formatCurrency(addOnsTotal)}</span>
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-slate-100 dark:border-slate-800 pt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
                <span>Total Amount</span>
                <span className="text-brand-600 dark:text-brand-400">{formatCurrency(grandTotal)}</span>
              </div>
              {advancePaid > 0 && (
                <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                  <span>Remaining Balance</span>
                  <span>{formatCurrency(remaining)}</span>
                </div>
              )}
            </div>
          </Card>
        </div>
      </div>

      {/* Phone-only bar — keeps Back and Continue reachable without scrolling
          all the way down. */}
      <div
        className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-100 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 px-4 py-3 backdrop-blur md:hidden"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 0.75rem)" }}
      >
        <div className="mb-2.5 flex items-center justify-between">
          <span className="text-sm text-slate-500 dark:text-slate-400">Total</span>
          <span className="text-base font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(grandTotal)}</span>
        </div>
        <div className="flex gap-3">{stepButtons}</div>
      </div>
    </div>
  );
}

function SummaryRow({
  icon: Icon,
  label,
  value,
  badge,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  badge?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2 text-slate-500 dark:text-slate-400">
        <Icon className="h-4 w-4 shrink-0" />
        <div className="min-w-0">
          <p className="text-xs">{label}</p>
          <p className="truncate font-medium text-slate-800 dark:text-slate-200">{value}</p>
        </div>
      </div>
      {badge && <Badge tone="slate">{badge}</Badge>}
    </div>
  );
}
