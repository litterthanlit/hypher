import type { ObjectKind } from "@/types";
import { CubeIcon, FolderIcon, PageIcon } from "@/components/icons";

/**
 * The icon for an object kind: project -> folder, note -> page, artifact -> cube
 * (docs/icons.md concept table). `.kind-icon` CSS sets the size it renders at in
 * the sidebar and search results (16px); `size` is that same size, so the right
 * drawing is picked.
 */
export function KindIcon({ kind, className, size = 16 }: { kind: ObjectKind; className?: string; size?: number }) {
  switch (kind) {
    case "project": return <FolderIcon size={size} className={className} />;
    case "note": return <PageIcon size={size} className={className} />;
    case "artifact": return <CubeIcon size={size} className={className} />;
  }
}
