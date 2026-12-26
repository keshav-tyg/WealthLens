import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

const useAuth = vi.hoisted(() => vi.fn());
vi.mock("@clerk/nextjs", () => ({ useAuth }));

import { AuthStatus } from "@/components/auth-status";

afterEach(cleanup);

test("shows progress after sign-in, while the next page loads", () => {
  useAuth.mockReturnValue({ isLoaded: true, isSignedIn: true });
  render(<AuthStatus />);
  expect(screen.getByRole("status").textContent).toContain("Signing you in");
});

test("shows progress while Clerk is loading", () => {
  useAuth.mockReturnValue({ isLoaded: false, isSignedIn: undefined });
  render(<AuthStatus />);
  expect(screen.getByRole("status").textContent).toContain("Loading");
});

test("shows nothing while the sign-in form is visible", () => {
  useAuth.mockReturnValue({ isLoaded: true, isSignedIn: false });
  render(<AuthStatus />);
  expect(screen.queryByRole("status")).toBeNull();
});
