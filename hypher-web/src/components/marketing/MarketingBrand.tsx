import Link from "next/link";
import { HypherLockup } from "@/components/HypherLockup";
import { HypherMark } from "@/components/HypherMark";

type MarketingBrandSize = "default" | "sm";

export function MarketingBrand({
  className = "",
  size = "default",
  markOnly = false,
}: {
  className?: string;
  size?: MarketingBrandSize;
  markOnly?: boolean;
}) {
  const markClass =
    size === "sm"
      ? "hypher-signal-mark--marketing hypher-signal-mark--marketing-sm"
      : "hypher-signal-mark--marketing";

  return (
    <Link
      href="/"
      className={`marketing-brand${size === "sm" ? " marketing-brand--sm" : ""}${className ? ` ${className}` : ""}`}
      aria-label="Hypher home"
    >
      {markOnly ? <HypherMark className={markClass} size={size} /> : <HypherLockup />}
    </Link>
  );
}
