import * as React from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { Copy, Phone } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

// Calls the guest as a normal phone call from the staff member's own phone.
// A phone asks before it dials. Many computers can't make calls and would
// just do nothing, so there the number is shown first.

export function CallButton({ phone, name, onPhone }: {
  /** Ready to dial, like +9779800000001. */
  phone: string;
  name: string;
  onPhone: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const close = React.useCallback(() => setOpen(false), []);

  if (onPhone) {
    return (
      <a href={`tel:${phone}`} aria-label={`Call ${name}`} className={cn(buttonVariants({ variant: "outline", size: "icon" }), "h-11 w-11 shrink-0")}>
        <Phone className="h-4 w-4" />
      </a>
    );
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(phone);
      toast.success("Number copied");
    } catch {
      toast.error("Could not copy. Please select the number and copy it yourself.");
    }
  };

  return (
    <>
      <Button size="sm" variant="outline" className="shrink-0" onClick={() => setOpen(true)}>
        <Phone className="h-4 w-4" /> Call
      </Button>
      {createPortal(
        <Dialog open={open} onClose={close} title={name === phone ? "Call this guest" : `Call ${name}`} className="max-w-sm">
          <p className="select-all rounded-2xl bg-slate-50 py-4 text-center text-2xl font-bold tabular-nums text-slate-900 dark:bg-slate-800 dark:text-slate-100">
            {phone}
          </p>
          <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
            Call the guest from your own phone. A Mac can also call through your iPhone: press Call.
          </p>
          <div className="mt-5 grid grid-cols-2 gap-2">
            <Button variant="outline" onClick={copy}>
              <Copy className="h-4 w-4" /> Copy number
            </Button>
            <a href={`tel:${phone}`} className={buttonVariants()}>
              <Phone className="h-4 w-4" /> Call
            </a>
          </div>
        </Dialog>,
        document.body,
      )}
    </>
  );
}
