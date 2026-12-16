"use client";

import { useEffect } from "react";

import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";

export default function ErrorPage({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <Panel className="max-w-md p-8 text-center" role="alert">
        <h1 className="text-xl font-semibold text-slate-950">We couldn&apos;t load this page</h1>
        <p className="mt-3 text-sm leading-6 text-slate-600">
          WealthLens couldn&apos;t load your data, so no figures are shown. Try again in a moment.
        </p>
        <Button type="button" className="mt-6" onClick={() => window.location.reload()}>
          Try again
        </Button>
      </Panel>
    </main>
  );
}
