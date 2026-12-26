import { NavLink, useNavigate } from "react-router-dom";
import { LogOut, Moon, Sun } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { moreGroups } from "@/components/layout/nav-items";
import { useAuth } from "@/hooks/useAuth";
import { useTheme } from "@/hooks/useTheme";
import { useNavBadges } from "@/hooks/useNavBadges";

/** Every page that is not in the phone's bottom bar, as cards, like in the mobile app. */
export default function More() {
  const { isAdmin, profile, signOut } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const badges = useNavBadges();
  const navigate = useNavigate();

  return (
    <div className="space-y-6">
      <h1 className="sr-only">More</h1>
      {moreGroups
        .filter((g) => !g.adminOnly || isAdmin)
        .map((group) => (
          <section key={group.label} aria-label={group.label}>
            <h2 className="px-1 pb-2.5 text-sm font-semibold text-slate-500 dark:text-slate-400">{group.label}</h2>
            <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
              {group.items.map(({ to, label, icon: Icon, badgeKey }) => {
                const count = badgeKey ? badges[badgeKey] : 0;
                return (
                  <NavLink
                    key={to}
                    to={to}
                    className="app-card flex flex-col gap-3.5 rounded-3xl border border-transparent bg-white p-3.5 transition-[scale] active:scale-[0.97] dark:border-slate-800 dark:bg-slate-900"
                  >
                    <span className="flex items-start justify-between">
                      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-50 text-brand-600 dark:text-brand-400">
                        <Icon className="h-[22px] w-[22px]" />
                      </span>
                      {count > 0 && (
                        <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-500 px-1 text-[11px] font-bold text-white">
                          {count > 9 ? "9+" : count}
                        </span>
                      )}
                    </span>
                    <span className="text-[15px] font-bold leading-tight tracking-[-0.02em] text-slate-900 dark:text-slate-100">{label}</span>
                  </NavLink>
                );
              })}
            </div>
          </section>
        ))}

      <Card className="space-y-4 p-5">
        <div>
          <p className="text-[17px] font-bold tracking-[-0.01em] text-slate-900 dark:text-slate-100">{profile?.full_name}</p>
          <p className="text-sm capitalize text-slate-500 dark:text-slate-400">{profile?.role}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" className="flex-1" onClick={toggleTheme}>
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            {theme === "dark" ? "Light mode" : "Dark mode"}
          </Button>
          <Button
            variant="destructive"
            size="sm"
            className="flex-1"
            onClick={async () => {
              await signOut();
              navigate("/login");
            }}
          >
            <LogOut className="h-4 w-4" /> Log out
          </Button>
        </div>
      </Card>
    </div>
  );
}
