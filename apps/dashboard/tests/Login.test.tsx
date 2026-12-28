import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { Login, ResetPassword } from "../src/pages/login/Login.tsx";
import { ToastProvider } from "../src/components/ui/toast.tsx";
import { supabase } from "../src/lib/supabaseClient.ts";

const session = { user: { email: "vet@clinic.test" } } as Session;

vi.mock("../src/lib/supabaseClient.ts", () => ({
  supabase: {
    auth: {
      resetPasswordForEmail: vi.fn().mockResolvedValue({ error: null }),
      updateUser: vi.fn().mockResolvedValue({ error: null }),
    },
  },
}));

function renderReset() {
  render(
    <MemoryRouter>
      <ToastProvider>
        <ResetPassword session={session} />
      </ToastProvider>
    </MemoryRouter>,
  );
}

describe("Login", () => {
  it("renders email/password fields and a submit button", () => {
    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText(/email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^password$/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign in/i })).toBeInTheDocument();
  });

  it("emails a password link, but only once there is an address to send it to", async () => {
    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>,
    );
    const forgot = screen.getByRole("button", { name: "Forgot password?" });
    await userEvent.click(forgot);
    expect(supabase.auth.resetPasswordForEmail).not.toHaveBeenCalled();

    await userEvent.type(screen.getByLabelText(/email/i), "vet@clinic.test");
    await userEvent.click(forgot);
    expect(supabase.auth.resetPasswordForEmail).toHaveBeenCalledWith("vet@clinic.test", {
      redirectTo: window.location.origin,
    });
    expect(await screen.findByRole("status")).toHaveTextContent("If vet@clinic.test has an account");
  });
});

describe("ResetPassword", () => {
  afterEach(() => window.history.replaceState(null, "", "/"));

  it("saves the new password", async () => {
    renderReset();
    await userEvent.type(screen.getByLabelText("New password"), "a-new-one");
    await userEvent.click(screen.getByRole("button", { name: "Save new password" }));
    expect(supabase.auth.updateUser).toHaveBeenCalledWith({ password: "a-new-one" });
  });

  it("never shows the form for a failed link, even with someone else signed in", () => {
    window.history.replaceState(null, "", "/reset-password#error=access_denied&error_code=otp_expired");
    renderReset();
    expect(screen.getByRole("link", { name: "Go to sign in" })).toBeInTheDocument();
    expect(screen.queryByLabelText("New password")).not.toBeInTheDocument();
  });
});
