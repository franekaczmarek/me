"use client";

import { useState } from "react";
import type { MailAccount } from "@/lib/tasks/mail/types";
import { pageEyebrow, pageTitle } from "@/components/styles";
import { AccountsCard } from "./AccountsCard";
import { DigestView } from "./DigestView";

/** The Mail tab: Claude's digest of the unread mail (main column) and the connected inboxes (side column). */
export function MailModule() {
  const [accounts, setAccounts] = useState<MailAccount[] | null>(null);

  return (
    <div className="flex flex-1 flex-col gap-6 px-4 py-5 md:px-10 md:py-9">
      <header>
        <p className={pageEyebrow}>Tasks</p>
        <h1 className={pageTitle}>Mail</h1>
      </header>
      <div className="flex flex-col gap-6 md:flex-row md:items-start md:gap-8">
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <DigestView accounts={accounts} />
      </div>
      <div className="flex w-full flex-col gap-4 md:w-80 md:shrink-0">
        <AccountsCard onChange={setAccounts} />
      </div>
      </div>
    </div>
  );
}
