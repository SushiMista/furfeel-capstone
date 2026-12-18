import { useCallback, useEffect, useId, useState, type DragEvent, type FormEvent, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import {
  AlertTriangle,
  Bug,
  Check,
  CheckCircle2,
  Clock,
  HelpCircle,
  ImagePlus,
  Inbox,
  LifeBuoy,
  MessageSquare,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
  Lightbulb,
  X,
} from "lucide-react";
import { supabase } from "../lib/supabaseClient.ts";
import { useAuth } from "../lib/useAuth.ts";
import { useCurrentRole } from "../lib/useCurrentRole.ts";
import {
  createBugReport,
  fetchMyBugReports,
  uploadBugReportAttachment,
  type CreateBugReportPayload,
} from "../lib/bugReportQueries.ts";
import type {
  BugReport,
  BugReportCategory,
  BugReportSeverity,
  BugReportStatus,
} from "../../../../packages/shared/types/index.ts";
import { Dialog } from "./ui/dialog.tsx";
import { Button } from "./ui/button.tsx";
import { Input, Textarea } from "./ui/input.tsx";
import { EmptyState } from "./ui/empty-state.tsx";
import { friendlyError } from "../lib/errors.ts";
import { cn } from "../lib/cn.ts";
import { formatPhilippineTime, timeAgo } from "../lib/time.ts";

interface ReportIssueModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onToast?: (type: "success" | "error" | "info", msg: string) => void;
}

const CATEGORIES: { id: BugReportCategory; label: string; desc: string; icon: typeof Bug }[] = [
  { id: "bug", label: "Something's broken", desc: "A button, page or screen misbehaves", icon: Bug },
  { id: "device_connection", label: "Collar connection", desc: "Pairing, dropouts or syncing", icon: Radio },
  { id: "telemetry_error", label: "Readings look wrong", desc: "Missing, late or odd stress data", icon: AlertTriangle },
  { id: "crash", label: "Crash or freeze", desc: "Blank screen or the app stops", icon: ShieldAlert },
  { id: "other", label: "Idea or question", desc: "A request or workflow suggestion", icon: Lightbulb },
];

/** Severity reuses the stress ramp's tones (docs/19) so "urgent" reads the same everywhere. */
const SEVERITIES: { id: BugReportSeverity; label: string; desc: string; dot: string }[] = [
  { id: "low", label: "Low", desc: "Cosmetic. Nothing is blocked.", dot: "bg-ink-muted" },
  { id: "medium", label: "Medium", desc: "Something's impaired, but there's a workaround.", dot: "bg-brand" },
  { id: "high", label: "High", desc: "You can't monitor a patient or save clinical data.", dot: "bg-moderate-fg" },
  { id: "critical", label: "Critical", desc: "Outage, data loss or repeated crashes.", dot: "bg-high-fg" },
];

const STATUS_CONFIG: Record<BugReportStatus, { label: string; className: string; icon: typeof Clock }> = {
  open: { label: "Open", className: "bg-mild-soft text-mild-fg", icon: Clock },
  in_progress: { label: "In progress", className: "bg-brand-soft text-brand-strong", icon: RefreshCw },
  resolved: { label: "Resolved", className: "bg-calm-soft text-calm-fg", icon: CheckCircle2 },
  dismissed: { label: "Dismissed", className: "bg-surface-alt text-ink-muted", icon: HelpCircle },
};

const FORM_ID = "report-issue-form";
const MAX_TITLE = 120;

function FieldLabel({ htmlFor, children, hint }: { htmlFor?: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="mb-1.5 flex items-baseline justify-between gap-3">
      <label htmlFor={htmlFor} className="text-sm font-semibold text-ink">
        {children}
      </label>
      {hint && <span className="text-xs text-ink-muted">{hint}</span>}
    </div>
  );
}

/** Selected-state styling shared by both option groups. */
const optionClass = (selected: boolean) =>
  cn(
    "relative rounded-md border text-left transition-[background-color,border-color,box-shadow,transform] duration-fast",
    "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand active:scale-[0.98]",
    selected
      ? "border-brand bg-brand-soft shadow-[inset_0_0_0_1px_var(--ff-brand)]"
      : "border-hairline bg-surface hover:border-brand/40 hover:bg-surface-alt",
  );

export function ReportIssueModal({ open, onOpenChange, onToast }: ReportIssueModalProps) {
  const location = useLocation();
  const { session } = useAuth();
  const { role, name, email } = useCurrentRole();
  const ids = useId();

  const [activeTab, setActiveTab] = useState<"new" | "history">("new");

  const [category, setCategory] = useState<BugReportCategory>("bug");
  const [severity, setSeverity] = useState<BugReportSeverity>("medium");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [attachmentPreview, setAttachmentPreview] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [showErrors, setShowErrors] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [submittedTicketId, setSubmittedTicketId] = useState<string | null>(null);

  const [myTickets, setMyTickets] = useState<BugReport[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(false);
  const [ticketsError, setTicketsError] = useState(false);

  const reporterName = name || session?.user.email?.split("@")[0] || "Veterinarian";
  const reporterEmail = email || session?.user.email || "";

  const currentRoute = location.pathname + location.search;
  const browserInfo = typeof navigator !== "undefined" ? navigator.userAgent : "Browser";
  const screenResolution =
    typeof window !== "undefined" ? `${window.innerWidth}x${window.innerHeight}` : "Unknown";

  const loadMyTickets = useCallback(async () => {
    if (!session?.user.id) return;
    setLoadingTickets(true);
    try {
      setMyTickets(await fetchMyBugReports(supabase, session.user.id));
      setTicketsError(false);
    } catch {
      setTicketsError(true); // History says so; the form still works
    } finally {
      setLoadingTickets(false);
    }
  }, [session?.user.id]);

  useEffect(() => {
    if (open && activeTab === "history") loadMyTickets();
  }, [open, activeTab, loadMyTickets]);

  // Free the preview's object URL when it's replaced or the modal unmounts.
  useEffect(() => {
    return () => {
      if (attachmentPreview) URL.revokeObjectURL(attachmentPreview);
    };
  }, [attachmentPreview]);

  const handleFilePick = (file: File | null) => {
    if (file && !file.type.startsWith("image/")) {
      onToast?.("error", "Attach an image file (PNG or JPG).");
      return;
    }
    setAttachmentFile(file);
    setAttachmentPreview(file ? URL.createObjectURL(file) : null);
  };

  const onDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragging(false);
    handleFilePick(e.dataTransfer.files?.[0] ?? null);
  };

  const titleMissing = !title.trim();
  const descMissing = !description.trim();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (titleMissing || descMissing) {
      setShowErrors(true);
      return;
    }

    setSubmitting(true);
    try {
      // A failed screenshot upload doesn't block the report, but the reporter is told.
      let attachmentUrl = "";
      let attachmentFailed = false;
      if (attachmentFile) {
        try {
          attachmentUrl = await uploadBugReportAttachment(supabase, attachmentFile);
        } catch {
          attachmentFailed = true;
        }
      }

      const diagnosticsBlock = includeDiagnostics
        ? `\n\n--- Diagnostic Context ---\n` +
          `• Route: ${currentRoute}\n` +
          `• User Role: ${role ?? "staff"}\n` +
          `• Screen: ${screenResolution}\n` +
          `• Client Time: ${new Date().toISOString()}\n` +
          (attachmentUrl ? `• Attachment: ${attachmentUrl}\n` : "")
        : "";

      const payload: CreateBugReportPayload = {
        user_id: session?.user.id ?? null,
        reporter_name: reporterName,
        reporter_email: reporterEmail,
        title: title.trim(),
        description: description.trim() + diagnosticsBlock,
        category,
        severity,
        app_version: "v1.4.2-dashboard",
        platform: `Web (${browserInfo})`,
        stack_trace: attachmentUrl || null,
      };

      const created = await createBugReport(supabase, payload);
      setSubmittedTicketId(created.id);
      onToast?.(
        attachmentFailed ? "error" : "success",
        attachmentFailed
          ? "Report sent, but the screenshot couldn't be attached. Describe what you saw in the report."
          : "Report sent to the FurFeel admins.",
      );

      setTitle("");
      setDescription("");
      setShowErrors(false);
      handleFilePick(null);
      loadMyTickets();
    } catch (err: unknown) {
      onToast?.("error", friendlyError(err, "send the report"));
    } finally {
      setSubmitting(false);
    }
  };

  const selectedSeverity = SEVERITIES.find((s) => s.id === severity)!;
  const onForm = activeTab === "new" && !submittedTicketId;

  const footer = onForm ? (
    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <div className="contents">
        <Button
          type="button"
          variant="outline"
          onClick={() => onOpenChange(false)}
          disabled={submitting}
          className="h-11 w-full sm:h-10 sm:w-auto"
        >
          Cancel
        </Button>
        <Button type="submit" form={FORM_ID} disabled={submitting} className="h-11 w-full sm:h-10 sm:w-auto">
          {submitting ? (
            <>
              <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" /> Sending…
            </>
          ) : (
            <>
              <Send className="h-4 w-4" aria-hidden="true" /> Send report
            </>
          )}
        </Button>
      </div>
    </div>
  ) : undefined;

  return (
    <Dialog
      open={open}
      onClose={() => onOpenChange(false)}
      title="Help and issue reporting"
      className="sm:max-w-2xl"
      sheet
      footer={footer}
    >
      {/* Segmented tabs: full width, thumb-sized on phones */}
      <div role="tablist" aria-label="Report or review" className="mb-5 grid grid-cols-2 gap-1 rounded-md bg-surface-alt p-1">
        {(
          [
            { id: "new", label: "New report", icon: LifeBuoy },
            { id: "history", label: "My reports", icon: MessageSquare },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setActiveTab(tab.id);
                if (tab.id === "new") setSubmittedTicketId(null);
              }}
              className={cn(
                "flex h-10 items-center justify-center gap-2 rounded-sm text-sm font-semibold transition-[background-color,color,box-shadow] duration-fast",
                "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand",
                active ? "bg-surface text-ink shadow-card" : "text-ink-muted hover:text-ink",
              )}
            >
              <Icon size={16} aria-hidden="true" />
              {tab.label}
              {tab.id === "history" && myTickets.length > 0 && (
                <span className="rounded-pill bg-brand-soft px-1.5 text-xs font-bold tabular-nums text-brand">
                  {myTickets.length}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {activeTab === "new" ? (
        submittedTicketId ? (
          <div className="flex flex-col items-center px-2 py-8 text-center">
            <span className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-calm-soft text-calm-fg">
              <CheckCircle2 size={30} aria-hidden="true" />
            </span>
            <h3 className="m-0 text-lg font-bold text-ink">Report sent</h3>
            <p className="m-0 mt-1 max-w-sm text-sm text-ink-muted">
              Ticket <span className="font-mono font-bold text-ink">#{submittedTicketId.slice(0, 8)}</span> is with the
              FurFeel admins. You'll see their reply under My reports.
            </p>
            <div className="mt-6 flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
              <Button variant="outline" className="h-11 sm:h-10" onClick={() => setSubmittedTicketId(null)}>
                Report something else
              </Button>
              <Button className="h-11 sm:h-10" onClick={() => setActiveTab("history")}>
                View my reports
              </Button>
            </div>
          </div>
        ) : (
          <form id={FORM_ID} onSubmit={handleSubmit} noValidate className="flex flex-col gap-6">
            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-2 p-0 text-sm font-semibold text-ink">What's it about?</legend>
              <div role="radiogroup" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {CATEGORIES.map((cat) => {
                  const Icon = cat.icon;
                  const selected = category === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setCategory(cat.id)}
                      className={cn(optionClass(selected), "flex min-h-14 items-center gap-3 px-3 py-2.5")}
                    >
                      <span
                        className={cn(
                          "flex h-9 w-9 shrink-0 items-center justify-center rounded-md transition-colors duration-fast",
                          selected ? "bg-brand text-surface" : "bg-surface-alt text-ink-muted",
                        )}
                      >
                        <Icon size={17} aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-ink">{cat.label}</span>
                        <span className="block text-xs text-ink-muted">{cat.desc}</span>
                      </span>
                      {selected && <Check size={16} className="shrink-0 text-brand" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-2 p-0 text-sm font-semibold text-ink">How urgent is it?</legend>
              <div role="radiogroup" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {SEVERITIES.map((sev) => {
                  const selected = severity === sev.id;
                  return (
                    <button
                      key={sev.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setSeverity(sev.id)}
                      className={cn(optionClass(selected), "flex h-11 items-center justify-center gap-2 px-3 text-sm font-semibold text-ink")}
                    >
                      <span className={cn("h-2.5 w-2.5 rounded-full", sev.dot)} aria-hidden="true" />
                      {sev.label}
                    </button>
                  );
                })}
              </div>
              <p className="m-0 mt-2 text-xs text-ink-muted" aria-live="polite">
                {selectedSeverity.desc}
              </p>
            </fieldset>

            <div>
              <FieldLabel htmlFor={`${ids}-title`} hint={`${title.length}/${MAX_TITLE}`}>
                Short summary
              </FieldLabel>
              <Input
                id={`${ids}-title`}
                placeholder="Collar dropped off the board during a stress spike"
                value={title}
                maxLength={MAX_TITLE}
                onChange={(e) => setTitle(e.target.value)}
                aria-invalid={showErrors && titleMissing}
                aria-describedby={showErrors && titleMissing ? `${ids}-title-err` : undefined}
                className={cn("h-11", showErrors && titleMissing && "border-high-fg")}
              />
              {showErrors && titleMissing && (
                <p id={`${ids}-title-err`} className="m-0 mt-1.5 text-xs font-medium text-high-fg">
                  Add a short summary.
                </p>
              )}
            </div>

            <div>
              <FieldLabel htmlFor={`${ids}-desc`}>What happened?</FieldLabel>
              <Textarea
                id={`${ids}-desc`}
                rows={5}
                placeholder="What you were doing, which dog or collar was involved, and the steps to make it happen again."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                aria-invalid={showErrors && descMissing}
                aria-describedby={showErrors && descMissing ? `${ids}-desc-err` : undefined}
                className={cn("text-sm", showErrors && descMissing && "border-high-fg")}
              />
              {showErrors && descMissing && (
                <p id={`${ids}-desc-err`} className="m-0 mt-1.5 text-xs font-medium text-high-fg">
                  Describe what happened.
                </p>
              )}
            </div>

            <div>
              <FieldLabel hint="Optional">Screenshot</FieldLabel>
              {attachmentPreview ? (
                <div className="flex items-center gap-3 rounded-md border border-hairline bg-surface-alt p-2">
                  <img
                    src={attachmentPreview}
                    alt="Screenshot to attach"
                    className="h-16 w-24 shrink-0 rounded-sm border border-hairline object-cover"
                  />
                  <span className="min-w-0 flex-1 truncate text-sm text-ink">{attachmentFile?.name}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => handleFilePick(null)}
                    aria-label="Remove screenshot"
                    className="h-9 w-9 shrink-0 px-0"
                  >
                    <X size={16} />
                  </Button>
                </div>
              ) : (
                <label
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={onDrop}
                  className={cn(
                    "flex cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-dashed px-4 py-5 text-center transition-colors duration-fast",
                    "focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand",
                    dragging ? "border-brand bg-brand-soft" : "border-hairline bg-surface hover:border-brand/50 hover:bg-surface-alt",
                  )}
                >
                  <ImagePlus size={22} className="text-brand" aria-hidden="true" />
                  <span className="text-sm font-semibold text-ink">
                    <span className="hidden sm:inline">Drop an image here or </span>
                    <span className="text-brand">choose a file</span>
                  </span>
                  <span className="text-xs text-ink-muted">PNG or JPG</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) => handleFilePick(e.target.files?.[0] ?? null)}
                  />
                </label>
              )}
            </div>

            <label className="flex cursor-pointer items-start gap-3 rounded-md border border-hairline bg-surface-alt px-3 py-3">
              <input
                type="checkbox"
                checked={includeDiagnostics}
                onChange={(e) => setIncludeDiagnostics(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--ff-brand)]"
              />
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-ink">Include page and browser details</span>
                <span className="block text-xs text-ink-muted">
                  Sent as {reporterName}
                  {reporterEmail && ` (${reporterEmail})`} from{" "}
                  <span className="font-mono text-ink">{currentRoute}</span>. Helps admins reproduce it.
                </span>
              </span>
            </label>
          </form>
        )
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-ink-muted">Reports sent from your account</span>
            <Button variant="outline" size="sm" onClick={loadMyTickets} disabled={loadingTickets} className="h-9 gap-1.5">
              <RefreshCw className={cn("h-3.5 w-3.5", loadingTickets && "animate-spin")} aria-hidden="true" />
              Refresh
            </Button>
          </div>

          {loadingTickets && myTickets.length === 0 ? (
            <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading your reports">
              {[0, 1].map((i) => (
                <div key={i} className="h-24 animate-pulse rounded-md bg-surface-alt motion-reduce:animate-none" />
              ))}
            </div>
          ) : ticketsError && myTickets.length === 0 ? (
            <EmptyState icon={<Inbox size={24} strokeWidth={1.75} />}>
              Couldn&apos;t load your reports. Check your connection and reopen this window.
            </EmptyState>
          ) : myTickets.length === 0 ? (
            <EmptyState icon={<Inbox size={24} strokeWidth={1.75} />}>
              You haven't sent any reports yet.
            </EmptyState>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {myTickets.map((ticket) => {
                const status = STATUS_CONFIG[ticket.status];
                const StatusIcon = status.icon;
                const cat = CATEGORIES.find((c) => c.id === ticket.category);
                return (
                  <li key={ticket.id} className="rounded-md border border-hairline bg-surface p-3 sm:p-4">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 rounded-pill px-2 py-0.5 text-xs font-semibold",
                          status.className,
                        )}
                      >
                        <StatusIcon size={12} aria-hidden="true" />
                        {status.label}
                      </span>
                      <span className="text-xs text-ink-muted">{cat?.label ?? ticket.category.replace("_", " ")}</span>
                      <time
                        dateTime={ticket.created_at}
                        title={formatPhilippineTime(ticket.created_at)}
                        className="ml-auto text-xs text-ink-muted"
                      >
                        {timeAgo(ticket.created_at)}
                      </time>
                    </div>
                    <h4 className="m-0 mt-2 text-sm font-semibold text-ink">{ticket.title}</h4>
                    <p className="m-0 mt-1 line-clamp-2 whitespace-pre-wrap text-xs text-ink-muted">
                      {ticket.description.split("\n\n--- Diagnostic Context ---")[0]}
                    </p>
                    {ticket.admin_notes && (
                      <div className="mt-3 rounded-sm border-l-2 border-brand bg-brand-soft px-3 py-2">
                        <div className="text-xs font-semibold text-brand-strong">Admin reply</div>
                        <p className="m-0 mt-0.5 whitespace-pre-wrap text-sm text-ink">{ticket.admin_notes}</p>
                      </div>
                    )}
                    <div className="mt-2 font-mono text-[11px] text-ink-muted">#{ticket.id.slice(0, 8)}</div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </Dialog>
  );
}
