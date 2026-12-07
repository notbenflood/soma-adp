import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

type Theme = "light" | "dark";
export type ThemePreference = Theme | "system";
export const TEXT_SIZE_OPTIONS = [
  { value: "extra-small", label: "Extra small" },
  { value: "small", label: "Small" },
  { value: "default", label: "Default" },
  { value: "large", label: "Large" },
  { value: "extra-large", label: "Extra large" },
] as const;
export type TextSize = (typeof TEXT_SIZE_OPTIONS)[number]["value"];

interface ThemeContextValue {
  theme: Theme;
  themePreference: ThemePreference;
  textSize: TextSize;
  setTheme: (theme: ThemePreference) => void;
  setTextSize: (size: TextSize) => void;
  toggleTheme: () => void;
}

const THEME_STORAGE_KEY = "paperclip.theme";
const TEXT_SIZE_STORAGE_KEY = "paperclip.textSize";
const DARK_THEME_COLOR = "#18181b";
const LIGHT_THEME_COLOR = "#ffffff";
const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

function resolveThemeFromDocument(): Theme {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function readPreference(key: string) {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function resolveSystemTheme(): Theme {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return resolveThemeFromDocument();
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyTheme(theme: Theme) {
  if (typeof document === "undefined") return;
  const isDark = theme === "dark";
  const root = document.documentElement;
  root.classList.toggle("dark", isDark);
  root.style.colorScheme = isDark ? "dark" : "light";
  syncThemeColor();
}

export function syncThemeColor() {
  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  if (!(themeColorMeta instanceof HTMLMetaElement)) return;

  const root = document.documentElement;
  const mobileColor = getComputedStyle(root).getPropertyValue("--mobile-status-bar-color").trim();
  const defaultColor = root.classList.contains("dark") ? DARK_THEME_COLOR : LIGHT_THEME_COLOR;
  themeColorMeta.setAttribute("content", mobileColor || defaultColor);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [themePreference, setTheme] = useState<ThemePreference>(() => {
    const stored = readPreference(THEME_STORAGE_KEY);
    return stored === "light" || stored === "dark" ? stored : "system";
  });
  const [systemTheme, setSystemTheme] = useState(resolveSystemTheme);
  const [textSize, setTextSize] = useState<TextSize>(() => {
    const stored = readPreference(TEXT_SIZE_STORAGE_KEY);
    return TEXT_SIZE_OPTIONS.find((option) => option.value === stored)?.value ?? "default";
  });
  const theme = themePreference === "system" ? systemTheme : themePreference;
  const toggleTheme = useCallback(() => setTheme((current) => (
    (current === "system" ? resolveSystemTheme() : current) === "dark" ? "light" : "dark"
  )), []);

  useEffect(() => {
    if (themePreference !== "system" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = (event: MediaQueryListEvent) => setSystemTheme(event.matches ? "dark" : "light");
    setSystemTheme(media.matches ? "dark" : "light");
    media.addEventListener("change", handleChange);
    return () => media.removeEventListener("change", handleChange);
  }, [themePreference]);

  useEffect(() => {
    applyTheme(theme);
    try {
      if (themePreference === "system") localStorage.removeItem(THEME_STORAGE_KEY);
      else localStorage.setItem(THEME_STORAGE_KEY, themePreference);
    } catch {
      // Ignore local storage write failures in restricted environments.
    }
  }, [theme, themePreference]);

  useEffect(() => {
    document.documentElement.dataset.paperclipTextSize = textSize;
    try {
      if (textSize === "default") localStorage.removeItem(TEXT_SIZE_STORAGE_KEY);
      else localStorage.setItem(TEXT_SIZE_STORAGE_KEY, textSize);
    } catch {
      // Keep the selected size available for this session.
    }
  }, [textSize]);

  const value = useMemo(
    () => ({ theme, themePreference, setTheme, toggleTheme, textSize, setTextSize }),
    [theme, themePreference, toggleTheme, textSize],
  );

  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return context;
}
