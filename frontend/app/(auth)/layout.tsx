import { AuthGate } from "@/components/AuthProvider";

// Centered card for login / signup. Logged-in users are sent to the app.
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthGate requireAuth={false}>
      <div className="flex flex-1 items-center justify-center bg-[#f4f4f6] p-4 dark:bg-zinc-950">
        <div className="w-full max-w-sm rounded-2xl border border-[#e6e6ea] bg-white p-7 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="mb-6 flex flex-col items-center gap-2">
            <span aria-hidden className="flex size-11 items-center justify-center rounded-xl bg-[#ff6b57] text-lg font-bold text-white">
              M
            </span>
            <p className="text-2xl font-bold tracking-tight">Me</p>
          </div>
          {children}
        </div>
      </div>
    </AuthGate>
  );
}
