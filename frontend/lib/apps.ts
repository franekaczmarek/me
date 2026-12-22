// The apps of the "Me" ecosystem: the launcher, the app switcher and each app's tabs read from here.
// Add a new app (or a tab of an app) here.

import type { IconName } from "@/components/Icon";

export type AppTab = {
  href: string;
  label: string;
  icon: IconName;
  /** Icon colour in the sidebar (default: the app's colour). */
  color?: string;
  /** One of the (at most 4) sections on the phone's bottom bar; the rest sit under "More". */
  primary?: boolean;
};

export type MeApp = {
  id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  /** Where the app opens: its first tab. */
  href: string;
  tabs: AppTab[];
  /** Backend path answering {line} for the launcher tile (e.g. bills due), called with ?today=. */
  glance?: string;
};

/** Routes of the modules, for links between apps. */
export const ROUTES = {
  todo: "/tasks/todo",
  calendar: "/tasks/calendar",
  mail: "/tasks/mail",
  timeline: "/life/timeline",
  overview: "/budget/overview",
  transactions: "/budget/transactions",
  recurring: "/budget/recurring",
  plan: "/budget/plan",
  accounts: "/budget/accounts",
  import: "/budget/import",
  categories: "/budget/categories",
  loans: "/budget/loans",
  investments: "/budget/investments",
} as const;

export const APPS: MeApp[] = [
  {
    id: "tasks",
    name: "Tasks",
    description: "Your days, calendar and inbox in one plan.",
    icon: "✅",
    color: "#ff6b57",
    href: ROUTES.todo,
    tabs: [
      { href: ROUTES.todo, label: "To-do", icon: "todo", primary: true },
      { href: ROUTES.calendar, label: "Calendar", icon: "calendar", color: "#4f8ef7", primary: true },
      { href: ROUTES.mail, label: "Mail", icon: "mail", color: "#a37cf0", primary: true },
    ],
  },
  {
    id: "life",
    name: "Life",
    description: "The story of your life on one timeline.",
    icon: "🌿",
    color: "#9b87f5",
    href: ROUTES.timeline,
    tabs: [{ href: ROUTES.timeline, label: "Timeline", icon: "timeline", primary: true }],
  },
  {
    id: "budget",
    glance: "/budget/glance",
    name: "Budget",
    description: "Where your money comes from and goes.",
    icon: "💰",
    color: "#34c38f",
    href: ROUTES.overview,
    tabs: [
      { href: ROUTES.overview, label: "Overview", icon: "overview", primary: true },
      { href: ROUTES.transactions, label: "Transactions", icon: "transactions", color: "#4f8ef7", primary: true },
      { href: ROUTES.plan, label: "Year plan", icon: "plan", color: "#a37cf0", primary: true },
      { href: ROUTES.recurring, label: "Bills & income", icon: "recurring", color: "#f2b33d", primary: true },
      { href: ROUTES.loans, label: "Loans", icon: "loans", color: "#ff6b57" },
      { href: ROUTES.investments, label: "Investments", icon: "investments", color: "#2bb5c4" },
      { href: ROUTES.import, label: "Import", icon: "import", color: "#8e8e93" },
      { href: ROUTES.accounts, label: "Accounts", icon: "accounts", color: "#8e8e93" },
      { href: ROUTES.categories, label: "Categories", icon: "categories", color: "#f27fb2" },
    ],
  },
];

const within = (pathname: string, prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);

/** The app a page belongs to (none for the launcher and settings). */
export function appFor(pathname: string): MeApp | undefined {
  return APPS.find((app) => within(pathname, `/${app.id}`));
}

/** Whether a tab is the current page (or a page inside it). */
export function isActiveTab(pathname: string, tab: AppTab): boolean {
  return within(pathname, tab.href);
}

/** Old module URLs (before apps) → their new place; used by next.config.ts. */
const LEGACY_MODULES = ["todo", "calendar", "mail", "timeline"] as const;

export const LEGACY_REDIRECTS: { source: string; destination: string }[] = [
  ...LEGACY_MODULES.map((module) => ({ source: `/${module}`, destination: ROUTES[module] })),
  ...APPS.map((app) => ({ source: `/${app.id}`, destination: app.href })),
];
