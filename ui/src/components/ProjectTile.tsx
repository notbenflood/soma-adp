import { cn } from "../lib/utils";
import { useId, type CSSProperties } from "react";
import { PROJECT_FULL_SQUARE, type ProjectIconName } from "@paperclipai/shared";
import { getProjectIcon, getProjectImage, projectImageUrl } from "../lib/project-icons";

export function ProjectGlyph({ icon, className, style }: {
  icon?: string | null;
  className?: string;
  style?: CSSProperties;
}) {
  if (icon === PROJECT_FULL_SQUARE) {
    return <span className={cn("inline-block rounded-sm bg-current", className)} style={style} aria-hidden="true" />;
  }
  const image = getProjectImage(icon);
  if (image) {
    const src = projectImageUrl(image.name);
    return image.mask
      ? <MaskedProjectImage src={src} icon={image.mask} className={className} />
      : <img src={src} alt="" className={cn("rounded-sm object-cover", className)} />;
  }
  const Icon = getProjectIcon(icon);
  return <Icon className={className} style={style} aria-hidden="true" />;
}

function MaskedProjectImage({ src, icon, className }: { src: string; icon: ProjectIconName; className?: string }) {
  const id = useId();
  const Icon = getProjectIcon(icon);
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <mask id={id}>
          <Icon color="white" width={24} height={24} />
        </mask>
      </defs>
      <image href={src} width={24} height={24} mask={`url(#${id})`} />
    </svg>
  );
}

/**
 * Reusable project tile (IA Phase 3 — PAP-58; icon picker added PAP-68 part 3).
 *
 * Default render is a neutral gray rounded rectangle with a folder icon.
 * An optional `color` tints the background; an optional `icon` selects which
 * Lucide glyph or project image to render (defaults to `folder`).
 *
 * Used by the Projects list rows and the project detail header. Both `color`
 * and `icon` live on the project itself (`project.color` / `project.icon`).
 */

export type ProjectTileSize = "xs" | "sm" | "md" | "lg";

const SIZE_STYLES: Record<ProjectTileSize, { box: string; icon: string }> = {
  xs: { box: "h-4 w-4 rounded-sm", icon: "h-2.5 w-2.5" },
  sm: { box: "h-6 w-6 rounded-md", icon: "h-3.5 w-3.5" },
  md: { box: "h-7 w-7 rounded-lg", icon: "h-4 w-4" },
  lg: { box: "h-9 w-9 rounded-lg", icon: "h-5 w-5" },
};

export interface ProjectTileProps {
  /** Optional project color. When unset, the tile stays neutral gray. */
  color?: string | null;
  /** Optional Lucide glyph, full square, or gradient appearance. Defaults to `folder`. */
  icon?: string | null;
  size?: ProjectTileSize;
  className?: string;
}

export function ProjectTile({ color, icon, size = "md", className }: ProjectTileProps) {
  const dims = SIZE_STYLES[size];
  const square = icon === PROJECT_FULL_SQUARE;
  const fillsTile = square || Boolean(getProjectImage(icon));
  const tinted = !fillsTile && Boolean(color);

  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex shrink-0 items-center justify-center",
        dims.box,
        fillsTile && "overflow-hidden",
        tinted ? "text-white" : "bg-muted text-muted-foreground",
        className,
      )}
      style={tinted ? { backgroundColor: color ?? undefined } : undefined}
    >
      <ProjectGlyph
        icon={icon}
        className={fillsTile ? "size-full" : dims.icon}
        style={square && color ? { color } : undefined}
      />
    </span>
  );
}
