// Hand-written types mirroring supabase/migrations/20260707000000_init.sql.
// If you change the schema, update this file (or regenerate with:
//   supabase gen types typescript --project-id <ref> > src/lib/database.types.ts
// once your Supabase project is live).

export type UserRole = "admin" | "receptionist";
export type StaffStatus = "active" | "disabled";
export type RoomStatus = "available" | "occupied" | "cleaning" | "maintenance";
export type BookingSource = "walk_in" | "phone" | "whatsapp" | "website" | "booking_com" | "airbnb";
export type PaymentMethod = "cash" | "esewa" | "khalti" | "bank_transfer";
export type PaymentStatus = "paid" | "partial" | "unpaid";
export type BookingStatus =
  | "pending_approval"
  | "payment_under_review"
  | "confirmed"
  | "checked_in"
  | "checked_out"
  | "cancelled"
  | "rejected"
  | "expired";
export type TransactionType = "advance" | "partial" | "final" | "refund";
export type PricingMethod = "daily" | "monthly";

export interface Profile {
  id: string;
  full_name: string;
  username: string;
  phone: string | null;
  role: UserRole;
  status: StaffStatus;
  created_by: string | null;
  created_at: string;
}

export interface Guest {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  nationality: string | null;
  passport_number: string | null;
  guest_count: number;
  notes: string | null;
  id_document_path: string | null;
  /** Apartment door password given to this guest (staff only). */
  door_password: string | null;
  /** Guest agreed to receive booking updates on WhatsApp. */
  whatsapp_consent: boolean;
  /** When consent was last turned on (set by a database trigger). */
  whatsapp_consent_at: string | null;
  created_at: string;
}

export interface Room {
  id: string;
  room_number: string;
  room_type: string;
  price: number;
  status: RoomStatus;
  image_url: string | null;
  created_at: string;
}

export interface Booking {
  id: string;
  booking_number: string;
  guest_id: string;
  room_id: string;
  guest_count: number;
  check_in: string;
  check_out: string;
  nights: number;
  total_amount: number;
  advance_paid: number;
  remaining_balance: number;
  /** Informational line-item, not netted into total_amount automatically. */
  discount: number;
  /** Informational line-item, not netted into total_amount automatically. */
  tax: number;
  booking_source: BookingSource;
  payment_method: PaymentMethod | null;
  payment_status: PaymentStatus;
  booking_status: BookingStatus;
  pricing_method: PricingMethod | null;
  approved_at: string | null;
  approved_by: string | null;
  approved_by_name: string | null;
  rejected_at: string | null;
  rejected_by: string | null;
  rejected_by_name: string | null;
  rejection_reason: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  /** Set once, at creation, by create_public_booking() — see
   *  20260803000000_verification_and_payment_review.sql. Always true for
   *  every website booking (the DB refuses to create one otherwise); always
   *  false for staff-created bookings (walk-in/phone/admin), which never go
   *  through this gate at all. */
  email_verified: boolean;
  /** Always false for now — no SMS/OTP provider is configured yet. Shown
   *  honestly as "not verified" rather than faked; wiring up real phone
   *  verification later just means setting this true from a new
   *  verify-phone-otp edge function, no schema change needed. */
  phone_verified: boolean;
  verified_at: string | null;
  /** Path in the private 'payment-screenshots' storage bucket — staff
   *  upload the guest's WhatsApp-sent screenshot here when reviewing a
   *  payment_under_review booking. Use supabase.storage.from('payment-screenshots').createSignedUrl(). */
  payment_screenshot_path: string | null;
  payment_verified_at: string | null;
  payment_verified_by: string | null;
  payment_verified_by_name: string | null;
  admin_notes: string | null;
  /** Set by cancel_booking() when staff cancel a confirmed/checked_in
   *  booking from the Bookings list (e.g. a guest leaves early). At that
   *  point total_amount is also clipped down to whatever advance_paid
   *  already was, so the payment already collected stays as non-refundable
   *  revenue while remaining_balance becomes 0 - nothing further is owed. */
  cancelled_at: string | null;
  cancelled_by: string | null;
  cancellation_reason: string | null;
}

/** Return shape of the shared public.calculate_booking_price() RPC — the
 *  single place daily-vs-monthly pricing is decided, called by both this
 *  dashboard and the guest website. */
export interface BookingPriceQuote {
  nights: number;
  pricing_method: PricingMethod;
  daily_rate: number;
  monthly_rate: number | null;
  /** Monthly rate ÷ 30, rounded to 2 decimals — what's actually charged per
   *  night once a stay hits the long-stay threshold. Prorated, not a flat
   *  monthly fee, so a 45-night stay costs more than a 30-night one. */
  long_term_daily_rate: number | null;
  total_amount: number;
}

export interface PricingSettingsRow {
  room_type_key: "single" | "double" | "family";
  monthly_rate: number;
  updated_at: string;
}

export interface PricingConfigRow {
  id: true;
  long_stay_threshold_nights: number;
  updated_at: string;
}

export interface Transaction {
  id: string;
  /** Empty (null) when the booking was later deleted; the payment is kept. */
  booking_id: string | null;
  /** Copy of the booking number, kept even after the booking is deleted. */
  booking_number: string | null;
  guest_id: string | null;
  amount: number;
  payment_method: PaymentMethod;
  transaction_type: TransactionType;
  notes: string | null;
  created_by: string | null;
  created_at: string;
}

export type ServiceStatus = "active" | "inactive";

export interface Service {
  id: string;
  name: string;
  price: number;
  status: ServiceStatus;
  created_at: string;
}

export interface BookingService {
  id: string;
  booking_id: string;
  service_id: string | null;
  name: string;
  unit_price: number;
  quantity: number;
  created_at: string;
}

export interface BookingWithRelations extends Booking {
  guest: Guest;
  room: Room;
}

export interface TransactionWithRelations extends Transaction {
  booking: Pick<Booking, "id" | "booking_number"> | null;
  guest: Pick<Guest, "id" | "full_name"> | null;
}

export interface AuthCode {
  id: string;
  code: string;
  created_by: string;
  expires_at: string;
  used_at: string | null;
  used_by: string | null;
  created_at: string;
}

export type NotificationChannel = "sms" | "whatsapp" | "email";
export type NotificationTemplate =
  | "booking_approved"
  | "booking_rejected"
  | "new_booking_alert"
  | "pending_confirmation"
  | "payment_screenshot_requested"
  | "booking_confirmation"
  | "payment_update";
export type NotificationStatus = "pending" | "sent" | "failed" | "retrying";

/** A row in the guest-notification outbox — written by approve_booking() /
 *  reject_booking() (status starts 'pending'), then updated by the admin
 *  dashboard's NotificationService once it has actually tried to send
 *  through a provider (see src/lib/notifications/). */
export interface NotificationLog {
  id: string;
  booking_id: string | null;
  guest_id: string | null;
  channel: NotificationChannel;
  template: NotificationTemplate;
  recipient: string | null;
  provider: string | null;
  /** Email-only subject line (e.g. "Booking Confirmed – Jikmis Apartment").
   *  Always null for sms/whatsapp rows. */
  subject: string | null;
  message: string;
  status: NotificationStatus;
  failure_reason: string | null;
  retry_count: number;
  sent_at: string | null;
  created_at: string;
  /** WhatsApp (Meta Cloud API) fields — null for every other channel. */
  whatsapp_message_id: string | null;
  delivery_status: WhatsAppDeliveryStatus | null;
  delivered_at: string | null;
  read_at: string | null;
  invoice_path: string | null;
  transaction_id: string | null;
  dedupe_key: string | null;
  updated_at: string;
}

export type WhatsAppDeliveryStatus = "sent" | "delivered" | "read" | "failed";

export interface AuditLog {
  id: string;
  action: string;
  booking_id: string | null;
  performed_by: string | null;
  admin_id: string | null;
  auth_code_id: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
}

export type ExpensePaymentMethod = "cash" | "bank_transfer" | "online_payment";
export type ExpenseStatus = "paid" | "pending";
export type ExpensePriority = "low" | "medium" | "high";
export type RecurrenceInterval = "weekly" | "monthly" | "yearly";

export interface ExpenseCategory {
  id: string;
  name: string;
  is_default: boolean;
  /** Null = no budget set for this category (not the same as a 0 budget). */
  monthly_budget: number | null;
  created_by: string | null;
  created_at: string;
}

export interface Expense {
  id: string;
  title: string;
  category_id: string;
  amount: number;
  date: string;
  payment_method: ExpensePaymentMethod;
  paid_by: string | null;
  description: string | null;
  receipt_url: string | null;
  status: ExpenseStatus;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExpenseWithCategory extends Expense {
  category: Pick<ExpenseCategory, "id" | "name"> | null;
}

export interface ExpenseReminder {
  id: string;
  title: string;
  due_date: string | null;
  amount: number | null;
  priority: ExpensePriority;
  is_completed: boolean;
  completed_at: string | null;
  is_recurring: boolean;
  recurrence_interval: RecurrenceInterval | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

// Minimal Supabase `Database` generic used by the typed client.
// Kept loose (not table-by-table) so the app compiles without the CLI-generated file.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Database = any;

export type MediaCategory = "gallery" | "cafe" | "rooms" | "video_tour" | "banner" | "other";
export interface MediaItem {
  id: string;
  title: string;
  category: MediaCategory;
  media_type: "image" | "video";
  file_url: string;
  storage_path: string;
  caption: string | null;
  /** Optional room this photo/video belongs to (AI assistant, Step 7). */
  room_id: string | null;
  sort_order: number;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** A kind of service contact, such as Plumber. Admins can add more. */
export interface ContactCategory {
  id: string;
  name: string;
  /** Which picture to show. See CATEGORY_ICONS. */
  icon: string;
  sort_order: number;
  created_at: string;
}

/** A technician, worker or supplier from outside the hotel. */
export interface ServiceContact {
  id: string;
  name: string;
  category_id: string;
  phone: string;
  whatsapp: string | null;
  alt_phone: string | null;
  company: string | null;
  address: string | null;
  description: string | null;
  availability: string | null;
  notes: string | null;
  /** A file in the private contact-photos bucket. */
  photo_path: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ServiceContactWithRelations extends ServiceContact {
  category: ContactCategory | null;
  /** The day of the newest work record. */
  last_work_date: string | null;
}

/** One job a service contact did. The amount is only a note, not an expense. */
export interface ServiceContactWork {
  id: string;
  contact_id: string;
  work_date: string;
  work_type: string;
  notes: string | null;
  amount_paid: number | null;
  recorder: { full_name: string } | null;
  created_at: string;
}
