"use client";

import Link from "next/link";
import { UserButton } from "@clerk/nextjs";
import { SearchIcon } from "./Icons";

type Props = {
  /** Fixed top-right (capture) vs inline in main toolbar (workspace) */
  layout: "floating" | "toolbar";
  showSearch?: boolean;
  onSearchClick?: () => void;
  showBetaAdmin?: boolean;
  /** Hide Settings/Beta links when the adjacent sidebar already hosts them. */
  hideSettingsLinks?: boolean;
};

export function AppChromeNav({ layout, showSearch, onSearchClick, showBetaAdmin, hideSettingsLinks = false }: Props) {
  const navClass = layout === "floating" ? "app-chrome-nav app-chrome-nav--floating" : "main-toolbar__end";

  return (
    <div className={navClass}>
      {showSearch && onSearchClick ? (
        <button type="button" className="btn-search" onClick={onSearchClick} aria-label="Search">
          <SearchIcon />
          Search
          <kbd className="toolbar-kbd">⌘K</kbd>
        </button>
      ) : null}
      {!hideSettingsLinks && showBetaAdmin ? (
        <Link href="/app/settings/beta" className="main-toolbar-settings">
          Pilot admin
        </Link>
      ) : null}
      {!hideSettingsLinks ? (
        <Link href="/app/settings" className="main-toolbar-settings">
          Settings
        </Link>
      ) : null}
      <UserButton />
    </div>
  );
}
