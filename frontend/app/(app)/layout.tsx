import Link from "next/link";
import { AppNav } from "@/components/AppNav";
import { AppSwitcher } from "@/components/AppSwitcher";
import { AuthGate } from "@/components/AuthProvider";
import { ProfileMenu } from "@/components/ProfileMenu";

// Shell for all logged-in pages: home link, app switcher, the current app's tabs, profile menu.
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthGate requireAuth>
      <div className="flex min-h-full flex-1 flex-col bg-[#faf7f2] dark:bg-zinc-950">
        <header className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-1 sm:gap-4">
            <Link
              href="/"
              aria-label="Me home"
              className="hidden shrink-0 bg-gradient-to-r from-[#ff7a6b] to-[#ffa36c] bg-clip-text text-lg font-bold tracking-tight text-transparent sm:inline"
            >
              Me
            </Link>
            <AppSwitcher />
            <AppNav />
          </div>
          <ProfileMenu />
        </header>
        <main className="flex flex-1 flex-col">{children}</main>
      </div>
    </AuthGate>
  );
}
