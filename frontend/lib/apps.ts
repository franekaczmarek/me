// The apps of the "Me" ecosystem: the launcher, the app switcher and each app's tabs read from here.
// Add a new app (or a tab of an app) here.

export type AppTab = { href: string; label: string };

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
    color: "#ff7a6b",
    href: ROUTES.todo,
    tabs: [
      { href: ROUTES.todo, label: "To-do" },
      { href: ROUTES.calendar, label: "Calendar" },
      { href: ROUTES.mail, label: "Mail" },
    ],
  },
  {
    id: "life",
    name: "Life",
    description: "The story of your life on one timeline.",
    icon: "🌿",
    color: "#9b87f5",
    href: ROUTES.timeline,
    tabs: [{ href: ROUTES.timeline, label: "Timeline" }],
  },
  {
    id: "budget",
    glance: "/budget/glance",
    name: "Budget",
    description: "Where your money comes from and goes.",
    icon: "💰",
    color: "#f2c14e",
    href: ROUTES.overview,
    tabs: [
      { href: ROUTES.overview, label: "Overview" },
      { href: ROUTES.transactions, label: "Transactions" },
      { href: ROUTES.plan, label: "Year plan" },
      { href: ROUTES.recurring, label: "Bills & income" },
      { href: ROUTES.loans, label: "Loans" },
      { href: ROUTES.investments, label: "Investments" },
      { href: ROUTES.import, label: "Import" },
      { href: ROUTES.accounts, label: "Accounts" },
      { href: ROUTES.categories, label: "Categories" },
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
