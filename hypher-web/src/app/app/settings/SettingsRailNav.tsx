"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentType } from "react";
import { IntegrationsIcon, KeyIcon, OverviewIcon, UserIcon } from "@/components/Icons";

type RailLink = { href: string; label: string; Icon: ComponentType<{ className?: string }> };

const LINKS: RailLink[] = [
  { href: "/app/settings", label: "Overview", Icon: OverviewIcon },
  { href: "/app/settings/integrations", label: "Integrations", Icon: IntegrationsIcon },
  { href: "/app/settings/api-keys", label: "API keys", Icon: KeyIcon },
];

const ADMIN_LINK: RailLink = { href: "/app/settings/beta", label: "Pilot admin", Icon: UserIcon };

export function SettingsRailNav({ showBetaAdmin }: { showBetaAdmin: boolean }) {
  const pathname = usePathname();
  const links = showBetaAdmin ? [...LINKS, ADMIN_LINK] : LINKS;
  return (
    <nav className="settings-rail__nav">
      {links.map(({ href, label, Icon }) => {
        const current = pathname === href;
        return (
          <Link
            key={href}
            href={href}
            className={`settings-rail__link${current ? " is-active" : ""}`}
            aria-current={current ? "page" : undefined}
          >
            <Icon />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
