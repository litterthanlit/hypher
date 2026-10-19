"use client";

import Link from "next/link";
import { UserButton } from "@clerk/nextjs";
import { SearchIcon } from "@/components/icons";

type Props = {
  /** Fixed top-right (capture) vs inline in main toolbar (workspace) */
  layout: "floating" | "toolbar";
  showSearch?: boolean;
  onSearchClick?: () => void;
  showBetaAdmin?: boolean;
};

export function AppChromeNav({ layout, showSearch, onSearchClick, showBetaAdmin }: Props) {
  const navClass = layout === "floating" ? "app-chrome-nav app-chrome-nav--floating" : "main-toolbar__end";

  return (
    <div className={navClass}>
      {showSearch && onSearchClick ? (
        <button type="button" className="btn-search" onClick={onSearchClick} aria-label="Search">
          <SearchIcon size={13} />
          Search
          <kbd className="toolbar-kbd">⌘K</kbd>
        </button>
      ) : null}
      {showBetaAdmin ? (
        <Link href="/app/settings/beta" className="main-toolbar-settings">
          Beta
        </Link>
      ) : null}
      <Link href="/app/settings" className="main-toolbar-settings">
        Settings
      </Link>
      <UserButton />
    </div>
  );
}
