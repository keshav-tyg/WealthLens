"use client";

import { useAuth } from "@clerk/nextjs";

import { LoadingMessage } from "@/components/loading-message";

// Clerk's form renders nothing before it loads and after sign-in succeeds.
// Without this, the overlay would be blank at those moments.
export function AuthStatus() {
  const { isLoaded, isSignedIn } = useAuth();

  if (!isLoaded) {
    return <LoadingMessage>Loading…</LoadingMessage>;
  }

  return isSignedIn ? <LoadingMessage>Signing you in…</LoadingMessage> : null;
}
