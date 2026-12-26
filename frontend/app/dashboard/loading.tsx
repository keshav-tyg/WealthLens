import { LoadingMessage } from "@/components/loading-message";

export default function DashboardLoading() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <LoadingMessage>Loading your dashboard…</LoadingMessage>
    </main>
  );
}
