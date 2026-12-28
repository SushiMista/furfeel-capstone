import { expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { App } from "../src/App.tsx";

// The address an emailed password link opens, in place before App loads.
vi.hoisted(() => window.history.replaceState(null, "", "/#access_token=x&type=recovery"));

vi.mock("../src/lib/supabaseClient.ts", () => ({
  supabase: {
    auth: {
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      // Like supabase-js with a working link: sign in, then empty the "#".
      getSession: async () => {
        window.location.hash = "";
        return { data: { session: { user: { email: "vet@clinic.test" } } } };
      },
    },
  },
}));

it("an emailed password link lands on the site root and opens the new-password form", async () => {
  render(<App />);
  expect(await screen.findByText("This is for vet@clinic.test.")).toBeInTheDocument();
});
