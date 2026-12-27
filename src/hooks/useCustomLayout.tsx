import * as React from "react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { applySaved, loadLayout, saveLayout, type StaffLayout, type Zones } from "@/lib/custom-layout";

interface CustomLayoutValue {
  /** Only computers have their own layout. Phones and tablets always show the standard one. */
  isComputer: boolean;
  editing: boolean;
  setEditing: (editing: boolean) => void;
  layout: StaffLayout;
  setLayout: (layout: StaffLayout) => void;
}

const CustomLayoutContext = React.createContext<CustomLayoutValue | undefined>(undefined);

export function CustomLayoutProvider({ children }: { children: React.ReactNode }) {
  const staffId = useAuth().profile?.id ?? "";
  const isComputer = useMediaQuery("(min-width: 1024px)");
  const [editing, setEditing] = React.useState(false);
  const [layout, setLayoutState] = React.useState(() => loadLayout(staffId));
  const [layoutOf, setLayoutOf] = React.useState(staffId);
  if (layoutOf !== staffId) {
    setLayoutOf(staffId);
    setLayoutState(loadLayout(staffId));
  }

  const value = React.useMemo<CustomLayoutValue>(
    () => ({
      isComputer,
      editing: editing && isComputer,
      setEditing,
      layout,
      setLayout: (next) => {
        setLayoutState(next);
        saveLayout(staffId, next);
      },
    }),
    [isComputer, editing, layout, staffId],
  );
  return <CustomLayoutContext.Provider value={value}>{children}</CustomLayoutContext.Provider>;
}

export function useCustomLayout() {
  const ctx = React.useContext(CustomLayoutContext);
  if (!ctx) throw new Error("useCustomLayout must be used within CustomLayoutProvider");
  const { layout, setLayout } = ctx;

  const resetLayout = () => {
    setLayout({});
    toast("The standard layout is back", { action: { label: "Undo", onClick: () => setLayout(layout) } });
  };
  return { ...ctx, resetLayout };
}

/** One part of the layout, and how to change it. */
export function useZones(part: keyof StaffLayout, standard: Zones) {
  const { isComputer, editing, layout, setLayout } = useCustomLayout();
  const saved = isComputer ? layout[part] : undefined;
  const zones = React.useMemo(() => applySaved(standard, saved), [standard, saved]);
  const setZones = (next: Zones) => setLayout({ ...layout, [part]: { zones: next, known: standard } });
  return { zones, setZones, editing };
}
