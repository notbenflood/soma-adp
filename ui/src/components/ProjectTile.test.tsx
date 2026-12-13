import { updateProjectSchema, PROJECT_ICON_NAMES, PROJECT_IMAGE_NAMES } from "@paperclipai/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProjectTile } from "./ProjectTile";

describe("ProjectTile", () => {
  it("renders a neutral gray folder tile by default", () => {
    const markup = renderToStaticMarkup(<ProjectTile />);
    // Neutral tile uses the muted token, never an inline background color.
    expect(markup).toContain("bg-muted");
    expect(markup).toContain("text-muted-foreground");
    expect(markup).not.toContain("background-color");
    // Folder icon is the default when no icon prop is supplied.
    expect(markup).toContain("lucide-folder");
  });

  it("renders the chosen Lucide icon when an icon prop is provided", () => {
    const markup = renderToStaticMarkup(<ProjectTile icon="rocket" />);
    expect(markup).toContain("lucide-rocket");
    expect(markup).not.toContain("lucide-folder");
  });

  it("accepts all 20 saved project images and fills the existing tile", () => {
    expect(PROJECT_IMAGE_NAMES).toHaveLength(20);
    for (const icon of PROJECT_IMAGE_NAMES) {
      expect(updateProjectSchema.parse({ icon })).toEqual({ icon });
      const markup = renderToStaticMarkup(<ProjectTile icon={icon} size="xs" />);
      expect(markup).toContain(`src="/project-images/${icon.slice("image:".length)}.jpg"`);
      expect(markup).toContain("h-4 w-4");
      expect(markup).not.toContain("lucide-folder");
    }
    expect(updateProjectSchema.safeParse({ icon: "image:unknown" }).success).toBe(false);
  });

  it("saves and renders a full square with a solid color", () => {
    expect(updateProjectSchema.parse({ icon: "square" })).toEqual({ icon: "square" });
    const markup = renderToStaticMarkup(<ProjectTile icon="square" color="var(--foreground)" />);
    expect(markup).toContain("bg-current");
    expect(markup).toContain("color:var(--foreground)");
    expect(markup).not.toContain("<svg");
  });

  it("fills the entire sharp square with its image and keeps both corner radii at zero", () => {
    const icon = "image:ocean-blue:sharp-square";
    expect(updateProjectSchema.parse({ icon })).toEqual({ icon });
    expect(updateProjectSchema.parse({ icon: "sharp-square" })).toEqual({ icon: "sharp-square" });
    const markup = renderToStaticMarkup(<ProjectTile icon={icon} />);
    const tile = markup.match(/<span[^>]*>/)?.[0];
    const image = markup.match(/<img[^>]*>/)?.[0];
    expect(tile).toContain("rounded-none");
    expect(tile).not.toContain("rounded-lg");
    expect(image).toContain('src="/project-images/ocean-blue.jpg"');
    expect(image).toContain("rounded-none");
    expect(image).toContain("size-full");
    expect(markup).not.toContain("<svg");
  });

  it("fills an existing icon mask with a gradient image", () => {
    const icon = "image:ocean-blue:rocket";
    expect(updateProjectSchema.parse({ icon })).toEqual({ icon });
    expect(updateProjectSchema.safeParse({ icon: "image:ocean-blue:unknown" }).success).toBe(false);
    const markup = renderToStaticMarkup(<ProjectTile icon={icon} size="xs" />);
    expect(markup).toContain("<mask id=");
    expect(markup).toContain("lucide-rocket");
    expect(markup).toContain('<image href="/project-images/ocean-blue.jpg"');
    expect(markup).toContain('mask="url(#');
  });

  it("falls back to the folder icon for an unknown icon name", () => {
    const markup = renderToStaticMarkup(<ProjectTile icon="not-a-real-icon" />);
    expect(markup).toContain("lucide-folder");
  });

  it("tints the background when a color is provided", () => {
    const markup = renderToStaticMarkup(<ProjectTile color="#22c55e" />);
    expect(markup).toContain("background-color:#22c55e");
    expect(markup).toContain("text-white");
    // Tinted tile drops the muted neutral background.
    expect(markup).not.toContain("bg-muted");
    expect(markup).toContain("lucide-folder");
  });

  it("treats null color as neutral (not tinted)", () => {
    const markup = renderToStaticMarkup(<ProjectTile color={null} />);
    expect(markup).toContain("bg-muted");
    expect(markup).not.toContain("background-color");
  });

  it("applies size styles", () => {
    const markup = renderToStaticMarkup(<ProjectTile size="lg" />);
    expect(markup).toContain("h-9 w-9");
  });
});

it.each(["building-2","house","dollar-sign","waves"] as const)("accepts and renders the persisted %s icon in the existing Lucide family",icon=>{
 expect(PROJECT_ICON_NAMES).toContain(icon);expect(updateProjectSchema.parse({icon})).toEqual({icon});expect(renderToStaticMarkup(<ProjectTile icon={icon}/>)).toContain(`lucide-${icon}`);
});
