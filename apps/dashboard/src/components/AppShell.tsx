import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useMediaQuery } from "../lib/useMediaQuery.ts";
import { NavLink, useLocation } from "react-router-dom";
import {
  Activity,
  BarChart3,
  BellRing,
  Bug,
  Building2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Dog,
  FileSearch,
  HeartPulse,
  LayoutDashboard,
  LifeBuoy,
  PawPrint,
  Radio,
  UserCog,
  MessageSquare,
  Menu,
  X,
} from "lucide-react";
import { useAuth } from "../lib/useAuth.ts";
import { useCurrentRole } from "../lib/useCurrentRole.ts";
import { cn } from "../lib/cn.ts";
import { AccountMenu } from "./AccountMenu.tsx";
import { DogPhoto } from "./DogPhoto.tsx";
import { ReportIssueModal } from "./ReportIssueModal.tsx";
import { supabase } from "../lib/supabaseClient.ts";
import { useToast } from "./ui/toast.tsx";
import { ImageAttachmentNotification } from "./ImageAttachmentNotification.tsx";
import { fetchAlertsQueue, fetchDog, getMediaSignedUrl } from "../lib/queries.ts";

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  end?: boolean;
}

interface NavGroup {
  id: string;
  label: string;
  adminOnly?: boolean;
  vetOnly?: boolean;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    id: "clinical",
    label: "Clinical Operations",
    vetOnly: true,
    items: [
      { to: "/", label: "Overview", icon: LayoutDashboard, end: true },
      { to: "/board", label: "Monitoring Board", icon: HeartPulse },
      { to: "/admission", label: "Patient Admission", icon: PawPrint },
      { to: "/patients", label: "Patient Dogs", icon: Dog },
      { to: "/alerts", label: "Alerts Queue", icon: BellRing },
      { to: "/messages", label: "Messages", icon: MessageSquare },
    ],
  },
  {
    id: "fleet",
    label: "Fleet & Telemetry",
    vetOnly: true,
    items: [
      { to: "/devices", label: "Device Management", icon: Radio },
      { to: "/reports", label: "Analytics & Reports", icon: BarChart3 },
    ],
  },
  {
    id: "admin",
    label: "Admin Console",
    adminOnly: true,
    items: [
      { to: "/admin/overview", label: "System Overview", icon: LayoutDashboard },
      { to: "/admin/users", label: "User Accounts", icon: UserCog },
      { to: "/admin/clinics", label: "Partner Clinics", icon: Building2 },
      { to: "/admin/devices", label: "Device Management", icon: Cpu },
      { to: "/admin/dogs", label: "Dog Management", icon: Dog },
      { to: "/admin/bugs", label: "Bug Reports", icon: Bug },
      { to: "/admin/audit", label: "Audit Logs", icon: FileSearch },
      { to: "/admin/health", label: "System Health", icon: Activity },
    ],
  },
];

/** Dashboard chrome: collapsible nested sidebar navigation with accordion groups,
 * logo header, PST alert badge counters, and state persistence. */
export function AppShell({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const { role } = useCurrentRole();
  const location = useLocation();
  const isDogPage = location.pathname.startsWith("/dogs/");
  const toast = useToast();

  const [savedCollapsed, setIsCollapsed] = useState<boolean>(() => {
    return localStorage.getItem("furfeel:sidebar-collapsed") === "true";
  });
  // Below lg the sidebar is a slide-in drawer, always shown full width; the
  // saved icon-only preference only applies where there's room for a rail.
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const isCollapsed = savedCollapsed && isDesktop;
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Close the drawer whenever the route changes (a nav link was tapped).
  useEffect(() => {
    setMobileNavOpen(false);
  }, [location.pathname]);

  // Drawer open on a phone: Escape closes it and the page behind stops scrolling.
  useEffect(() => {
    if (!mobileNavOpen || isDesktop) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileNavOpen(false);
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [mobileNavOpen, isDesktop]);

  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    clinical: true,
    fleet: true,
    admin: true,
  });

  const [openAlertCount, setOpenAlertCount] = useState<number>(0);

  const toggleCollapse = useCallback(() => {
    setIsCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem("furfeel:sidebar-collapsed", String(next));
      return next;
    });
  }, []);

  const toggleGroup = (groupId: string) => {
    setOpenGroups((prev) => ({
      ...prev,
      [groupId]: !prev[groupId],
    }));
  };

  // Fetch open alerts count for badge display
  useEffect(() => {
    if (!session) return;
    fetchAlertsQueue(supabase, "open")
      .then((openAlerts) => setOpenAlertCount(openAlerts.length))
      .catch(() => { });
  }, [session, location.pathname]);

  // Global realtime toast for new owner messages
  useEffect(() => {
    if (!session) return;

    const channel = supabase
      .channel("dog_messages_global")
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "dog_messages",
        },
        async (payload) => {
          try {
            const message = payload.new;
            if (message.author_user_id === session.user.id) return;
            const dog = await fetchDog(supabase, message.dog_id);
            if (!dog) return;

            if (message.media_type === "image") {
              const imageUrl = await getMediaSignedUrl(supabase, message.media_path, 3600);
              toast(
                "info",
                <ImageAttachmentNotification
                  dogId={dog.id}
                  dogName={dog.name}
                  imageUrl={imageUrl}
                  fileName={message.media_path.split("/").pop() || "photo.jpg"}
                  metaText="New message"
                />,
              );
            } else {
              toast(
                "info",
                <>
                  <DogPhoto dog={dog} className="h-9 w-9 rounded-full" />
                  <span className="min-w-0 break-words">New message about {dog.name}</span>
                </>,
              );
            }
          } catch (err) {
            console.error("Failed to process realtime message:", err);
          }
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [session, toast]);

  const [reportModalOpen, setReportModalOpen] = useState(false);

  // Global shortcut (Ctrl+Shift+B) to quickly report an issue from any screen
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setReportModalOpen(true);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  return (
    <div className="min-h-screen bg-surface">
      {/* Phone / tablet backdrop behind the open drawer */}
      {mobileNavOpen && !isDesktop && (
        <button
          type="button"
          aria-label="Close menu"
          onClick={() => setMobileNavOpen(false)}
          className="print-hidden fixed inset-0 z-30 bg-ink/40 backdrop-blur-sm lg:hidden"
        />
      )}

      {/* Sidebar: fixed rail from lg up, slide-in drawer below */}
      <aside
        id="app-sidebar"
        aria-label="Sidebar"
        className={cn(
          "print-hidden fixed bottom-0 left-0 top-0 z-40 flex h-[100dvh] flex-col border-r border-hairline bg-surface px-3 py-4",
          "transition-[transform,width] duration-300 ease-in-out motion-reduce:transition-none",
          "w-[min(18rem,85vw)] lg:translate-x-0",
          isCollapsed ? "lg:w-16" : "lg:w-64",
          mobileNavOpen ? "translate-x-0 shadow-card" : "-translate-x-full",
        )}
      >
        {/* Floating Outer Edge Hanging Toggle Button (desktop rail only) */}
        <button
          type="button"
          onClick={toggleCollapse}
          title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          className={cn(
            "absolute -right-3 top-5 z-40 hidden h-6 w-6 items-center lg:flex justify-center rounded-full border border-hairline bg-surface text-ink-muted shadow-md transition-all duration-fast",
            "hover:bg-brand-soft hover:text-brand-strong hover:scale-110 hover:border-brand/40",
          )}
        >
          {isCollapsed ? <ChevronRight size={13} /> : <ChevronLeft size={13} />}
        </button>

        {/* Header: Logo */}
        <div className="mb-5 flex items-center border-b border-hairline pb-3 px-1">
          {isCollapsed ? (
            <div className="flex w-full justify-center">
              <div className="flex h-9 w-9 items-center justify-center rounded-md bg-brand-soft text-brand font-bold shadow-xs">
                <PawPrint size={20} />
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand font-bold shadow-xs">
                <PawPrint size={20} />
              </div>
              <div className="flex flex-col min-w-0">
                <span className="text-base font-extrabold text-brand-ink truncate">FurFeel</span>
                <span className="text-[10px] font-semibold text-ink-muted uppercase tracking-wider truncate">
                  Clinical &amp; Fleet Ops
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close menu"
                className="ml-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-surface-alt hover:text-ink lg:hidden"
              >
                <X size={20} />
              </button>
            </div>
          )}
        </div>

        {/* Nested Navigation Accordions */}
        <nav className="flex flex-1 flex-col gap-4 overflow-y-auto pr-1" aria-label="Main navigation">
          {NAV_GROUPS.map((group) => {
            if (group.adminOnly && role !== "admin") return null;
            if (group.vetOnly && role === "admin") return null;
            const isOpen = openGroups[group.id] ?? true;

            return (
              <div key={group.id} className="flex flex-col gap-1">
                {/* Accordion Header (Expanded mode) */}
                {!isCollapsed ? (
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.id)}
                    className="flex w-full items-center justify-between px-2 py-1 text-xs font-bold uppercase tracking-wider text-ink-muted hover:text-ink transition-colors duration-fast"
                  >
                    <span>{group.label}</span>
                    {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </button>
                ) : (
                  <div className="h-px bg-hairline my-1" />
                )}

                {/* Sub-items List */}
                {(isCollapsed || isOpen) && (
                  <div className={cn("flex flex-col gap-1", !isCollapsed && "pl-1")}>
                    {group.items.map(({ to, label, icon: Icon, end }) => (
                      <NavLink
                        key={to}
                        to={to}
                        end={end}
                        title={isCollapsed ? label : undefined}
                        className={({ isActive }) =>
                          cn(
                            "flex items-center gap-2.5 rounded-md text-sm font-medium transition-colors duration-fast",
                            isCollapsed ? "justify-center p-2" : "px-3 py-2",
                            isActive
                              ? "bg-brand-soft text-brand-strong font-semibold"
                              : "text-ink-muted hover:bg-surface-alt hover:text-ink",
                          )
                        }
                      >
                        <div className="relative flex items-center justify-center">
                          <Icon size={18} className="flex-shrink-0" />
                          {to === "/alerts" && openAlertCount > 0 && isCollapsed && (
                            <span className="absolute -top-1.5 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-high-soft px-1 text-[10px] font-extrabold tabular-nums text-high-fg ring-2 ring-surface shadow-2xs">
                              {openAlertCount}
                            </span>
                          )}
                        </div>

                        {!isCollapsed && <span className="truncate flex-1">{label}</span>}

                        {/* Live Alert Count Badge (Expanded Mode) */}
                        {to === "/alerts" && openAlertCount > 0 && !isCollapsed && (
                          <span className="rounded-pill bg-high-soft px-2 py-0.5 text-xs font-bold tabular-nums text-high-fg">
                            {openAlertCount}
                          </span>
                        )}
                      </NavLink>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Support & Issue Reporting Action */}
        <div className="border-t border-hairline pt-2">
          <button
            type="button"
            onClick={() => setReportModalOpen(true)}
            title={isCollapsed ? "Report Issue / Feedback (Ctrl+Shift+B)" : undefined}
            className={cn(
              "flex w-full items-center gap-2.5 rounded-md text-xs font-semibold transition-colors duration-fast",
              isCollapsed
                ? "justify-center p-2 text-ink-muted hover:bg-surface-alt hover:text-brand"
                : "px-3 py-2 text-ink-muted hover:bg-brand-soft hover:text-brand",
            )}
          >
            <LifeBuoy size={16} className="text-brand flex-shrink-0" />
            {!isCollapsed && <span className="truncate flex-1 text-left">Report Issue / Help</span>}
            {!isCollapsed && (
              <kbd className="hidden sm:inline-block rounded border border-hairline bg-surface-alt px-1 py-0.2 text-[9px] font-mono text-ink-muted">
                ⌘⇧B
              </kbd>
            )}
          </button>
        </div>

        {/* Account Menu Footer */}
        <div className="border-t border-hairline pt-2">
          <AccountMenu
            email={session?.user.email ?? ""}
            isCollapsed={isCollapsed}
            onOpenReportModal={() => setReportModalOpen(true)}
          />
        </div>
      </aside>

      <div
        className={cn(
          "min-w-0 transition-[margin] duration-300 ease-in-out motion-reduce:transition-none",
          isCollapsed ? "lg:ml-16" : "lg:ml-64",
        )}
      >
        {/* Top bar below lg: menu, brand, alerts */}
        <header className="print-hidden sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-hairline bg-surface/95 px-2 backdrop-blur lg:hidden">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Open menu"
            aria-expanded={mobileNavOpen}
            aria-controls="app-sidebar"
            className="flex h-11 w-11 items-center justify-center rounded-md text-ink hover:bg-surface-alt"
          >
            <Menu size={22} />
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand">
              <PawPrint size={18} />
            </span>
            <span className="truncate text-base font-extrabold text-brand-ink">FurFeel</span>
          </div>
          <NavLink
            to="/alerts"
            aria-label={openAlertCount > 0 ? `Alerts, ${openAlertCount} open` : "Alerts"}
            className="relative flex h-11 w-11 items-center justify-center rounded-md text-ink hover:bg-surface-alt"
          >
            <BellRing size={20} />
            {openAlertCount > 0 && (
              <span className="absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-high-fg px-1 text-[10px] font-bold tabular-nums text-surface">
                {openAlertCount}
              </span>
            )}
          </NavLink>
        </header>

        <main className={cn("min-w-0", !isDogPage && "px-4 py-4 sm:px-6 sm:py-5 lg:px-8 lg:py-6")}>
          <div className={cn(!isDogPage && "mx-auto max-w-[1440px]")}>{children}</div>
        </main>
      </div>

      {/* Vet to Admin Help & Issue Modal */}
      <ReportIssueModal
        open={reportModalOpen}
        onOpenChange={setReportModalOpen}
        onToast={toast}
      />
    </div>
  );
}
