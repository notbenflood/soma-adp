import {
  TreePalm, Triangle, Dog, Plane, Sailboat, HardHat, Utensils, Sun, Moon,
  Atom,
  Building2,
  House,
  DollarSign,
  Waves,
  Box,
  Boxes,
  Brain,
  Briefcase,
  Bug,
  Code,
  Cog,
  Compass,
  Cpu,
  Crown,
  Database,
  FileCode,
  Flame,
  Folder,
  Gem,
  GitBranch,
  Globe,
  Hammer,
  Heart,
  Hexagon,
  Layers,
  Lightbulb,
  Lock,
  Mail,
  MessageSquare,
  Package,
  Puzzle,
  Radar,
  Rocket,
  Search,
  Shield,
  Sparkles,
  Star,
  Target,
  Telescope,
  Terminal,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { Comet } from "./project-comet-icon";
import { PROJECT_ICON_NAMES, PROJECT_IMAGE_NAMES, type ProjectIconName, type ProjectImageName } from "@paperclipai/shared";

export const PROJECT_ICONS: Record<ProjectIconName, LucideIcon> = {
  folder: Folder,
  rocket: Rocket,
  code: Code,
  terminal: Terminal,
  database: Database,
  globe: Globe,
  package: Package,
  boxes: Boxes,
  box: Box,
  layers: Layers,
  briefcase: Briefcase,
  compass: Compass,
  target: Target,
  flame: Flame,
  zap: Zap,
  star: Star,
  bug: Bug,
  wrench: Wrench,
  hammer: Hammer,
  lightbulb: Lightbulb,
  sparkles: Sparkles,
  shield: Shield,
  lock: Lock,
  search: Search,
  cog: Cog,
  brain: Brain,
  cpu: Cpu,
  "git-branch": GitBranch,
  "file-code": FileCode,
  puzzle: Puzzle,
  gem: Gem,
  atom: Atom,
  heart: Heart,
  mail: Mail,
  "message-square": MessageSquare,
  crown: Crown,
  radar: Radar,
  telescope: Telescope,
  hexagon: Hexagon,
  "building-2": Building2,
  house: House,
  "dollar-sign": DollarSign,
  waves: Waves,
  "tree-palm": TreePalm, triangle: Triangle, dog: Dog, comet: Comet, plane: Plane, sailboat: Sailboat,
  "hard-hat": HardHat, utensils: Utensils, sun: Sun, moon: Moon,
};

export const PROJECT_ICON_LABELS: Partial<Record<ProjectIconName, string>> = {
 "tree-palm": "Palm tree", triangle: "Triangle", dog: "Dog face", comet: "Comet", plane: "Plane", sailboat: "Sailboat",
 "hard-hat": "Hard hat", utensils: "Fork and knife", sun: "Sun", moon: "Moon",
 "building-2": "Commercial buildings", house: "House", "dollar-sign": "Cash", waves: "Waves",
};

const PROJECT_IMAGE_LABELS: Record<ProjectImageName, string> = {
  "image:violet-rose": "Violet and rose",
  "image:green-teal": "Green and teal",
  "image:gold": "Gold",
  "image:rose-apricot": "Rose and apricot",
  "image:red-amber": "Red and amber",
  "image:copper": "Copper",
  "image:ocean-blue": "Ocean blue",
  "image:midnight-indigo": "Midnight indigo",
  "image:orchid-mint": "Orchid and mint",
  "image:lavender-honey": "Lavender and honey",
  "image:rose-cyan": "Rose and cyan",
  "image:cranberry-rose": "Cranberry and rose",
  "image:coral-navy": "Coral and navy",
  "image:marigold-teal": "Marigold and teal",
  "image:moss-lime": "Moss and lime",
  "image:evergreen": "Evergreen",
  "image:sage-fog": "Sage fog",
  "image:jade-plum": "Jade and plum",
  "image:glacier-lime": "Glacier and lime",
  "image:slate-blue": "Slate blue",
};

export function getProjectImage(value: string | null | undefined): {
  name: ProjectImageName;
  mask: ProjectIconName | null;
} | null {
  const [kind, image, glyph, extra] = value?.split(":") ?? [];
  if (kind !== "image" || extra !== undefined) return null;
  const name = PROJECT_IMAGE_NAMES.find((candidate) => candidate === `image:${image}`);
  if (!name) return null;
  if (glyph === undefined) return { name, mask: null };
  const mask = PROJECT_ICON_NAMES.find((candidate) => candidate === glyph);
  return mask ? { name, mask } : null;
}

export function projectImageAppearance(image: ProjectImageName, mask: ProjectIconName | null): string {
  return mask ? `${image}:${mask}` : image;
}

export function projectImageUrl(image: ProjectImageName): string {
  return `/project-images/${image.slice("image:".length)}.jpg`;
}

export const PROJECT_IMAGES = PROJECT_IMAGE_NAMES.map((name) => ({
  name,
  label: PROJECT_IMAGE_LABELS[name],
}));

const DEFAULT_ICON: ProjectIconName = "folder";

export function getProjectIcon(iconName: string | null | undefined): LucideIcon {
  if (iconName && PROJECT_ICON_NAMES.includes(iconName as ProjectIconName)) {
    return PROJECT_ICONS[iconName as ProjectIconName];
  }
  return PROJECT_ICONS[DEFAULT_ICON];
}
