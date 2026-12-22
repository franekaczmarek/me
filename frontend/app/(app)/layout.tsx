import { AppSwitcher } from "@/components/AppSwitcher";
import { AuthGate } from "@/components/AuthProvider";
import { BottomBar } from "@/components/BottomBar";
import { ProfileMenu } from "@/components/ProfileMenu";
import { Sidebar } from "@/components/Sidebar";

// Shell for all logged-in pages: a sidebar on desktop; on a phone a top bar (app switcher, profile) and a bottom bar.
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthGate requireAuth>
      <div className="flex min-h-full flex-1 bg-white text-stone-900 dark:bg-zinc-950 dark:text-zinc-100">
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-[#e6e6ea] bg-white/95 px-3 py-1.5 backdrop-blur md:hidden dark:border-zinc-800 dark:bg-zinc-950/95">
            <AppSwitcher />
            <ProfileMenu />
          </header>
          <main className="flex flex-1 flex-col pb-[calc(env(safe-area-inset-bottom)+56px)] md:pb-0">{children}</main>
        </div>
        <BottomBar />
      </div>
    </AuthGate>
  );
}
