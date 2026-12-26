// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const auth = vi.hoisted(() => ({ getToken: async () => "token", isSignedIn: true }));
vi.mock("@clerk/nextjs", () => ({ useAuth: () => auth }));

async function renderHistory(messages: unknown[]) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: messages }))));
  const { AdvisorChat } = await import("./advisor-chat");
  return render(<AdvisorChat />);
}

beforeEach(() => {
  // The component reads this once, when it is imported.
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "http://api.test");
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test("formats advisor answers that have no sources", async () => {
  const { container } = await renderHistory([
    { id: "1", role: "assistant", content: "Summary:\n\n1. **Groceries** went up\n2. **Travel** went down" },
  ]);

  expect((await screen.findByText("Groceries")).tagName).toBe("STRONG");
  expect(container.textContent).not.toContain("**");
});

test("keeps the figures saved with older answers", async () => {
  await renderHistory([
    { id: "1", role: "assistant", content: "You can **afford** it", dataPoints: [{ label: "Balance", value: "$900" }] },
  ]);

  expect((await screen.findByText("afford")).tagName).toBe("STRONG");
  expect(screen.getByText("$900")).toBeTruthy();
});

test("shows the user's own message exactly as typed", async () => {
  await renderHistory([{ id: "1", role: "user", content: "What does **this** mean?" }]);

  expect(await screen.findByText("What does **this** mean?")).toBeTruthy();
});
