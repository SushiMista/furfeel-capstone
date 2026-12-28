import { useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { Eye, EyeOff } from "lucide-react";
import { signIn } from "../../lib/useAuth.ts";
import { supabase } from "../../lib/supabaseClient.ts";
import { Button } from "../../components/ui/button.tsx";
import { Input, Label } from "../../components/ui/input.tsx";
import { useToast } from "../../components/ui/toast.tsx";

/** Brand panel: a paw with a pulse line running through it, FurFeel in one
 * image. Drawn in code so it follows the brand colour. */
function BrandPanel() {
  return (
    <div className="relative hidden overflow-hidden bg-brand lg:block lg:w-1/2">
      <svg
        viewBox="0 0 240 170"
        aria-hidden="true"
        className="absolute -right-[12%] -top-[4%] w-[105%] fill-white opacity-[.13]"
      >
        <ellipse cx="62" cy="52" rx="15" ry="20" />
        <ellipse cx="100" cy="36" rx="15" ry="21" />
        <ellipse cx="140" cy="36" rx="15" ry="21" />
        <ellipse cx="178" cy="52" rx="15" ry="20" />
        <path d="M120 66c-31 0-58 28-58 56 0 19 14 28 31 26 12-1 18-5 27-5s15 4 27 5c17 2 31-7 31-26 0-28-27-56-58-56z" />
      </svg>
      <svg
        viewBox="0 0 320 60"
        aria-hidden="true"
        className="absolute inset-x-0 top-[42%] w-full fill-none stroke-white opacity-85"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M0 34h104l12-22 18 44 14-30 8 8h164" />
      </svg>
      <h2 className="absolute bottom-14 left-14 m-0 text-5xl font-bold leading-[1.1] tracking-tight text-white">
        Every heartbeat,
        <br />
        in plain sight.
      </h2>
    </div>
  );
}

/** The frame both sign-in pages share: logo, one form, brand panel. */
function AuthPage({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <div className="flex min-h-screen">
      {/* Left panel — form */}
      <div className="flex w-full flex-col justify-between px-8 py-10 lg:w-1/2 lg:px-16 xl:px-24">
        {/* Top: logo */}
        <div className="flex items-center gap-2.5">
          <img
            src="/favicon.png"
            alt="FurFeel Logo"
            className="h-9 w-9 rounded-lg object-contain shadow-sm"
          />
          <span className="text-xl font-bold tracking-tight text-ink">
            FurFeel
          </span>
        </div>

        {/* Center: form content */}
        <div className="mx-auto w-full max-w-[400px] ff-enter">
          <h1 className="text-3xl font-bold tracking-tight text-ink">{title}</h1>
          <p className="mt-2 mb-8 break-words text-[15px] text-ink-muted">{intro}</p>
          {children}
        </div>

        {/* Bottom: footer note */}
        <p className="text-center text-xs text-ink-muted lg:text-left">
          Veterinary Dashboard — Decision support, not diagnosis.
        </p>
      </div>

      <BrandPanel />
    </div>
  );
}

function PasswordField({
  id,
  label,
  onChange,
  ...props
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: "current-password" | "new-password";
  placeholder?: string;
  minLength?: number;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Input
          id={id}
          type={show ? "text" : "password"}
          placeholder="••••••••"
          onChange={(e) => onChange(e.target.value)}
          required
          className="h-11 pr-10"
          {...props}
        />
        <button
          type="button"
          onClick={() => setShow(!show)}
          className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink transition-colors duration-fast"
          aria-label={show ? "Hide password" : "Show password"}
        >
          {show ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
    </div>
  );
}

function FormError({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="rounded-md bg-high-soft border border-high/20 px-4 py-3 text-sm text-high-fg leading-relaxed flex items-start gap-2"
    >
      <svg className="mt-0.5 h-4 w-4 shrink-0 text-high" viewBox="0 0 16 16" fill="currentColor">
        <path d="M8 1a7 7 0 100 14A7 7 0 008 1zm-.75 3.75a.75.75 0 011.5 0v3.5a.75.75 0 01-1.5 0v-3.5zM8 11a1 1 0 100 2 1 1 0 000-2z" />
      </svg>
      <span>{children}</span>
    </div>
  );
}

export function Login() {
  const [searchParams] = useSearchParams();
  const isOwnerRestricted = searchParams.get("error") === "owner_restricted";

  const emailRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(
    isOwnerRestricted
      ? "Access Denied: Dog owner accounts are restricted to the FurFeel Mobile App. Please log in using the mobile application."
      : null,
  );
  const [submitting, setSubmitting] = useState(false);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSentTo(null);
    const { error: signInError } = await signIn(email, password);
    setSubmitting(false);
    if (signInError) setError(signInError.message);
  }

  async function handleForgot() {
    // The browser itself asks for an email address when it's missing or incomplete.
    if (!emailRef.current?.reportValidity()) return;
    setSending(true);
    setError(null);
    setSentTo(null);
    // Back to the site root: Supabase's list of allowed return addresses has that one for
    // both the live site and localhost:5173. App.tsx takes it from there to ResetPassword.
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin,
    });
    setSending(false);
    if (resetError) setError(resetError.message);
    else setSentTo(email);
  }

  return (
    <AuthPage
      title="Welcome back"
      intro="Sign in to monitor your patients — they're waiting for you."
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="login-email">Email address</Label>
          <Input
            ref={emailRef}
            id="login-email"
            type="email"
            placeholder="vet@clinic.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            required
            className="h-11"
          />
        </div>

        <PasswordField
          id="login-password"
          label="Password"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
        />

        {/* Forgot password row */}
        <div className="flex items-center justify-end text-sm">
          <button
            type="button"
            className="font-medium text-brand hover:text-brand-strong transition-colors duration-fast"
            onClick={handleForgot}
            disabled={sending}
          >
            {sending ? "Sending…" : "Forgot password?"}
          </button>
        </div>

        {sentTo && (
          <p
            role="status"
            className="m-0 break-words rounded-md bg-brand-soft px-4 py-3 text-sm leading-relaxed text-ink"
          >
            If {sentTo} has an account, we&apos;ve emailed a link to set a new password. Not there
            in a few minutes? Check your spam folder.
          </p>
        )}

        {error && <FormError>{error}</FormError>}

        {/* Submit button */}
        <Button
          type="submit"
          disabled={submitting}
          className="h-11 text-[15px] font-semibold shadow-sm"
        >
          {submitting ? (
            <span className="flex items-center gap-2">
              <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
              Signing in…
            </span>
          ) : (
            "Sign in"
          )}
        </Button>
      </form>
    </AuthPage>
  );
}

/** Where the emailed link ends up. A working link arrives already signed in, so all that
 * is left is choosing the password. */
export function ResetPassword({ session }: { session: Session | null }) {
  const navigate = useNavigate();
  const toast = useToast();
  // supabase-js empties the "#" once a link works, so anything still in it means the link
  // failed. Then never show the form: on a shared computer the session may be a colleague's.
  const [failed] = useState(() => window.location.hash !== "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (failed || !session)
    return (
      <AuthPage
        title="This link has expired"
        intro="A password link works once, and only for a while. You can ask for a new one on the sign-in page."
      >
        <Link to="/login" className="font-medium text-brand hover:text-brand-strong">
          Go to sign in
        </Link>
      </AuthPage>
    );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setSaving(false);
    if (updateError) {
      setError(updateError.message);
      return;
    }
    toast("success", "Password changed");
    navigate("/", { replace: true });
  }

  return (
    <AuthPage title="Choose a new password" intro={`This is for ${session.user.email}.`}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <PasswordField
          id="new-password"
          label="New password"
          placeholder="At least 6 characters"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          minLength={6}
        />
        {error && <FormError>{error}</FormError>}
        <Button
          type="submit"
          disabled={saving}
          className="h-11 text-[15px] font-semibold shadow-sm"
        >
          {saving ? "Saving…" : "Save new password"}
        </Button>
      </form>
    </AuthPage>
  );
}
