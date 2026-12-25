import { Button } from "@/components/ui/button";
import { useBookingPrice } from "@/hooks/useBookingPrice";
import { toPaisa } from "@/lib/money";
import { formatExact, nightsBetween } from "@/lib/utils";

/**
 * Shown when staff change the dates of a booking: what the total was, what the
 * server says the new stay costs, and what is already paid. It never changes
 * the total by itself.
 *
 * With `onUseTotal` staff choose the total (Edit booking). Without it, the
 * server replaces the total when the form is saved (Modify request), and that
 * also removes the extras from it.
 */
export function StayPriceChange({
  roomId,
  checkIn,
  checkOut,
  oldTotal,
  paid,
  extras,
  chosenTotal,
  onUseTotal,
}: {
  roomId: string;
  checkIn: string;
  checkOut: string;
  oldTotal: number;
  paid: number;
  extras: number;
  chosenTotal?: number;
  onUseTotal?: (total: number) => void;
}) {
  const { quote, failed, retry } = useBookingPrice(roomId || undefined, checkIn, checkOut);
  const nights = nightsBetween(checkIn, checkOut);
  if (nights <= 0) return null;

  if (failed)
    return (
      <div className="flex items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
        <span>Couldn't load the price for these dates.</span>
        <Button type="button" size="sm" variant="outline" onClick={retry}>
          Try again
        </Button>
      </div>
    );
  if (!quote) return <p className="rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-500 dark:text-slate-400 dark:bg-slate-800/60">Loading the new price…</p>;

  const room = Number(quote.total_amount);
  const newTotal = onUseTotal ? (toPaisa(room) + toPaisa(extras)) / 100 : room;
  const chosen = chosenTotal ?? newTotal;
  // The old total already has the extras in it, so keeping it is not a loss.
  const keepsOldTotal = toPaisa(chosen) === toPaisa(oldTotal);
  const extrasLeftOut = extras > 0 && toPaisa(chosen) <= toPaisa(room) && !(onUseTotal && keepsOldTotal);
  const overpaid = toPaisa(paid) - toPaisa(newTotal);

  return (
    <div className="space-y-2 rounded-xl bg-slate-50 px-3 py-2.5 text-sm dark:bg-slate-800/60">
      <Row label="Old total" value={formatExact(oldTotal)} />
      <Row label={`New room price, ${nights} night${nights === 1 ? "" : "s"}`} value={formatExact(room)} />
      {extras > 0 && onUseTotal && <Row label="Extras" value={formatExact(extras)} />}
      <Row label="New total" value={formatExact(newTotal)} strong />
      <Row label="Paid" value={formatExact(paid)} />

      {extrasLeftOut && (
        <Warning>
          {onUseTotal
            ? `The total does not include the extras (${formatExact(extras)}).`
            : `The extras (${formatExact(extras)}) will be removed from the total.`}
        </Warning>
      )}
      {overpaid > 0 && (
        <Warning>
          The guest has paid {formatExact(overpaid / 100)} more than the new total. Record a refund first, or keep the old total.
        </Warning>
      )}

      {onUseTotal &&
        (toPaisa(chosen) === toPaisa(newTotal) ? (
          <p className="text-xs text-emerald-700 dark:text-emerald-400">The new total will be saved.</p>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-500 dark:text-slate-400">The total stays {formatExact(chosen)} unless you change it.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => onUseTotal(newTotal)}>
              Use the new total
            </Button>
          </div>
        ))}
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <p className="flex items-center justify-between gap-3 text-slate-600 dark:text-slate-400">
      <span>{label}</span>
      <span className={strong ? "font-semibold text-slate-900 dark:text-slate-100" : "font-medium text-slate-800 dark:text-slate-200"}>{value}</span>
    </p>
  );
}

function Warning({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg bg-amber-50 px-2.5 py-2 text-xs font-medium text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">{children}</p>;
}
