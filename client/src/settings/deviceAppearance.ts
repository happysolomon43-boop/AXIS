export type ThemeChoice = "light" | "dark" | "sepia" | "match_system";
export type AppliedTheme = Exclude<ThemeChoice, "match_system">;
export type DeviceAppearance = Readonly<{ theme: ThemeChoice; pageSize: number | null }>;
export type PageProfile = "literary" | "modern" | "warm";

export const appearanceKey = "axis.device-appearance.v1";
export const themeLabels: Readonly<Record<ThemeChoice, string>> = {
  light: "Light", dark: "Dark", sepia: "Sepia", match_system: "Match system",
};
export const phoneAppearanceQuery = "(max-width: 767.98px)";

export function defaultAppearance(): DeviceAppearance {
  return { theme: "light", pageSize: null };
}

export function validTheme(value: unknown): value is ThemeChoice {
  return typeof value === "string" && Object.hasOwn(themeLabels, value);
}

export function validPageSize(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 14 && value <= 28;
}

export function decodeAppearance(raw: string | null): DeviceAppearance {
  if (!raw || raw.length > 256) return defaultAppearance();
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value) ||
        Object.keys(value).length !== 2 || !Object.hasOwn(value, "theme") || !Object.hasOwn(value, "pageSize")) {
      return defaultAppearance();
    }
    const data = value as Record<string, unknown>;
    if (!validTheme(data.theme) || !(data.pageSize === null || validPageSize(data.pageSize))) return defaultAppearance();
    return { theme: data.theme, pageSize: data.pageSize };
  } catch { return defaultAppearance(); }
}

export function appliedTheme(choice: ThemeChoice, systemDark: boolean): AppliedTheme {
  return choice === "match_system" ? (systemDark ? "dark" : "light") : choice;
}

export function minimumPageSize(phone: boolean, profile: PageProfile): number {
  return phone ? (profile === "modern" ? 17 : 18) : 14;
}

export function appliedPageSize(desired: number | null, phone: boolean, profile: PageProfile): number {
  return Math.max(minimumPageSize(phone, profile), desired ?? (profile === "modern" ? 17 : 19));
}
