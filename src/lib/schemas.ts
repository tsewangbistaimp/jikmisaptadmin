import { z } from "zod";

export const bookingFormSchema = z
  .object({
    // Guest information
    full_name: z.string().trim().min(2, "Guest name is required"),
    phone: z
      .string()
      .trim()
      .min(7, "Enter a valid phone number")
      .regex(/^[0-9+\-\s()]+$/, "Enter a valid phone number"),
    nationality: z.string().trim().optional(),
    passport_number: z.string().trim().optional(),
    guest_count: z.number().int().min(1, "At least 1 guest"),
    whatsapp_consent: z.boolean().optional(),

    // Booking information
    room_id: z.string().min(1, "Select a room"),
    check_in: z.string().min(1, "Check-in date is required"),
    check_out: z.string().min(1, "Check-out date is required"),
    booking_source: z.enum(["walk_in", "phone", "whatsapp", "website", "booking_com", "airbnb"]),
    notes: z.string().trim().optional(),

    // Payment information
    total_amount: z.number().min(0, "Total amount can't be negative"),
    advance_paid: z.number().min(0, "Advance paid can't be negative"),
    payment_method: z.enum(["cash", "esewa", "khalti", "bank_transfer"]).optional(),
  })
  .refine((data) => new Date(data.check_out) > new Date(data.check_in), {
    message: "Check-out must be after check-in",
    path: ["check_out"],
  })
  // Note: advance_paid vs. grand total (room + add-ons) is validated in
  // NewBooking.tsx's onSubmit, since add-ons live outside this form schema.
  .refine((data) => data.advance_paid <= 0 || !!data.payment_method, {
    message: "Select a payment method",
    path: ["payment_method"],
  });

export type BookingFormValues = z.infer<typeof bookingFormSchema>;

export const roomFormSchema = z.object({
  room_number: z.string().trim().min(1, "Room number is required"),
  room_type: z.string().trim().min(1, "Room type is required"),
  price: z.number().min(0, "Price can't be negative"),
  status: z.enum(["available", "occupied", "cleaning", "maintenance"]),
});

export type RoomFormValues = z.infer<typeof roomFormSchema>;

export const staffFormSchema = z.object({
  full_name: z.string().trim().min(2, "Full name is required"),
  username: z
    .string()
    .trim()
    .min(3, "Username must be at least 3 characters")
    .regex(/^[a-z0-9._-]+$/i, "Letters, numbers, dots, dashes and underscores only"),
  email: z.string().trim().email("Enter a valid email"),
  phone: z.string().trim().optional(),
  password: z.string().min(8, "Password must be at least 8 characters"),
  role: z.enum(["admin", "receptionist"]),
});

export type StaffFormValues = z.infer<typeof staffFormSchema>;

export const expenseFormSchema = z.object({
  title: z.string().trim().min(2, "Expense title is required"),
  category_id: z.string().min(1, "Select a category"),
  amount: z.number().min(0.01, "Amount must be greater than 0"),
  date: z.string().min(1, "Date is required"),
  payment_method: z.enum(["cash", "bank_transfer", "online_payment"]),
  paid_by: z.string().trim().optional(),
  description: z.string().trim().optional(),
  status: z.enum(["paid", "pending"]),
});

export type ExpenseFormValues = z.infer<typeof expenseFormSchema>;

export const reminderFormSchema = z.object({
  title: z.string().trim().min(2, "Reminder title is required"),
  due_date: z.string().trim().optional(),
  amount: z.number().min(0, "Amount can't be negative").optional(),
  priority: z.enum(["low", "medium", "high"]),
  is_recurring: z.boolean().optional(),
  recurrence_interval: z.enum(["weekly", "monthly", "yearly"]).optional(),
});

export type ReminderFormValues = z.infer<typeof reminderFormSchema>;

export const categoryFormSchema = z.object({
  name: z.string().trim().min(2, "Category name is required"),
});

export type CategoryFormValues = z.infer<typeof categoryFormSchema>;

export const guestFormSchema = z.object({
  full_name: z.string().trim().min(2, "Guest name is required"),
  phone: z
    .string()
    .trim()
    .min(7, "Enter a valid phone number")
    .regex(/^[0-9+\-\s()]+$/, "Enter a valid phone number")
    .optional()
    .or(z.literal("")),
  nationality: z.string().trim().optional(),
  passport_number: z.string().trim().optional(),
  guest_count: z.number().int().min(1, "At least 1 guest"),
  door_password: z.string().trim().max(50, "Keep it under 50 characters").optional(),
  notes: z.string().trim().optional(),
});

export type GuestFormValues = z.infer<typeof guestFormSchema>;

const contactPhone = z
  .string()
  .trim()
  .max(30, "Enter a valid phone number")
  .regex(/^[0-9+() -]+$/, "Enter a valid phone number")
  .refine((phone) => phone.replace(/\D/g, "").length >= 7, "Enter a valid phone number");

/** The same limits as the service_contacts table. */
export const contactFormSchema = z.object({
  name: z.string().trim().min(2, "Name is required").max(120, "Keep it under 120 characters"),
  category_id: z.string().min(1, "Select a category"),
  phone: contactPhone,
  whatsapp: contactPhone.or(z.literal("")),
  alt_phone: contactPhone.or(z.literal("")),
  company: z.string().trim().max(120, "Keep it under 120 characters"),
  address: z.string().trim().max(300, "Keep it under 300 characters"),
  description: z.string().trim().max(1000, "Keep it under 1,000 characters"),
  availability: z.string().trim().max(200, "Keep it under 200 characters"),
  notes: z.string().trim().max(2000, "Keep it under 2,000 characters"),
  is_active: z.boolean(),
});

export type ContactFormValues = z.infer<typeof contactFormSchema>;

export const contactWorkFormSchema = z.object({
  work_date: z.string().min(1, "Date is required"),
  work_type: z.string().trim().min(1, "Write what work was done").max(200, "Keep it under 200 characters"),
  // Text, so an empty field stays empty and is not saved as 0.
  amount_paid: z
    .string()
    .trim()
    .regex(/^(\d{1,10}(\.\d{1,2})?)?$/, "Enter an amount like 1500 or 1500.50"),
  notes: z.string().trim().max(2000, "Keep it under 2,000 characters"),
});

export type ContactWorkFormValues = z.infer<typeof contactWorkFormSchema>;
