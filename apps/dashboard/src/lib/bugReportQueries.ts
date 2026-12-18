// Issue reports (docs/05 Admin → bug reports). Every call talks to Supabase and
// throws on failure. There is deliberately no local/mock fallback: a report that
// only lands in one browser's localStorage while the UI says "sent" never reaches
// an admin (QA 2026-12-18, finding #2).
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  BugReport,
  BugReportCategory,
  BugReportSeverity,
  BugReportStatus,
} from "../../../../packages/shared/types/index.ts";

/** Screenshots live in the private `media` bucket under this prefix; the report
 * stores the storage path and admins open it through a short-lived signed URL. */
export const BUG_REPORT_ATTACHMENT_PREFIX = "bug_reports/";

// Older builds kept a mock/local copy of reports here; drop it so nobody sees it.
try {
  if (typeof localStorage !== "undefined") localStorage.removeItem("furfeel:bug_reports_store");
} catch {
  // storage blocked — nothing to clean
}

export function isAttachmentPath(value: string | null | undefined): value is string {
  return Boolean(value?.startsWith(BUG_REPORT_ATTACHMENT_PREFIX));
}

export async function fetchBugReports(client: SupabaseClient): Promise<BugReport[]> {
  const { data, error } = await client
    .from("bug_reports")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as BugReport[];
}

export async function updateBugReport(
  client: SupabaseClient,
  id: string,
  updates: { status?: BugReportStatus; admin_notes?: string },
): Promise<BugReport> {
  const { data, error } = await client
    .from("bug_reports")
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select("*")
    .single();
  if (error) throw error;
  return data as BugReport;
}

export interface CreateBugReportPayload {
  user_id?: string | null;
  reporter_name: string;
  reporter_email: string;
  title: string;
  description: string;
  category: BugReportCategory;
  severity: BugReportSeverity;
  app_version?: string;
  platform?: string;
  stack_trace?: string | null;
}

export async function createBugReport(
  client: SupabaseClient,
  payload: CreateBugReportPayload,
): Promise<BugReport> {
  const { data, error } = await client
    .from("bug_reports")
    .insert({
      user_id: payload.user_id ?? null,
      reporter_name: payload.reporter_name,
      reporter_email: payload.reporter_email,
      title: payload.title,
      description: payload.description,
      category: payload.category,
      severity: payload.severity,
      status: "open" as BugReportStatus,
      app_version: payload.app_version ?? "web-dashboard",
      platform: payload.platform ?? (typeof navigator !== "undefined" ? navigator.userAgent : "Web dashboard"),
      stack_trace: payload.stack_trace ?? null,
      admin_notes: null,
    })
    .select("*")
    .single();
  if (error) throw error;
  if (!data) throw new Error("The report wasn't saved. Try again.");
  return data as BugReport;
}

export async function fetchMyBugReports(client: SupabaseClient, userId: string): Promise<BugReport[]> {
  const { data, error } = await client
    .from("bug_reports")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as BugReport[];
}

/** Uploads a screenshot and returns its storage path. Throws when the upload
 * fails, so the caller can tell the reporter instead of pretending it attached. */
export async function uploadBugReportAttachment(client: SupabaseClient, file: File): Promise<string> {
  const ext = (file.name.split(".").pop() || "png").toLowerCase().replace(/[^a-z0-9]/g, "") || "png";
  const path = `${BUG_REPORT_ATTACHMENT_PREFIX}${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await client.storage.from("media").upload(path, file, {
    cacheControl: "3600",
    upsert: false,
    contentType: file.type || undefined,
  });
  if (error) throw error;
  return path;
}

export async function deleteBugReport(client: SupabaseClient, id: string): Promise<void> {
  const { error } = await client.from("bug_reports").delete().eq("id", id);
  if (error) throw error;
}
