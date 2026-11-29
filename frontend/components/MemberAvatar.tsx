import { darken, lighten, withAlpha } from "@/lib/colors";

// A household member's initial on their colour.
export function MemberAvatar({
  member,
  size = "md",
  title,
}: {
  member: { name: string; color: string };
  size?: "sm" | "md";
  title?: string;
}) {
  const dims = size === "sm" ? "h-5 w-5 text-[10px]" : "h-9 w-9 text-sm";
  return (
    <span
      aria-hidden={title ? undefined : true}
      aria-label={title}
      title={title}
      role={title ? "img" : undefined}
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold text-(--label) dark:text-(--label-dark) ${dims}`}
      style={
        {
          backgroundColor: withAlpha(member.color, 0.18),
          "--label": darken(member.color, 0.45),
          "--label-dark": lighten(member.color, 0.45),
        } as React.CSSProperties
      }
    >
      {member.name.charAt(0).toUpperCase() || "?"}
    </span>
  );
}
