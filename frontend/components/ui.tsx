// Small shared form primitives.

export function Field({
  label,
  ...props
}: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="text-xs font-medium text-[#6e6e73] dark:text-zinc-400">{label}</span>
      <input
        {...props}
        className="h-11 rounded-[10px] border border-[#e6e6ea] bg-white px-3 text-base outline-none focus:border-[#ff6b57] dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
      />
    </label>
  );
}

export function Button({ className = "", ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className={`h-10 rounded-[10px] bg-[#ff6b57] px-4 text-sm font-semibold text-white hover:bg-[#f25a46] disabled:opacity-40 ${className}`}
    />
  );
}

export function Message({ kind, children }: { kind: "error" | "info"; children: React.ReactNode }) {
  const color =
    kind === "error"
      ? "bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300"
      : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300";
  return <p className={`rounded-xl px-3 py-2 text-sm ${color}`}>{children}</p>;
}
