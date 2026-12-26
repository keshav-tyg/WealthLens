import { LoaderCircle } from "lucide-react";

export function LoadingMessage({ children }: { children: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-3 text-sm font-medium text-slate-700">
      <LoaderCircle className="size-5 animate-spin text-[var(--color-accent)]" aria-hidden="true" />
      {children}
    </div>
  );
}
