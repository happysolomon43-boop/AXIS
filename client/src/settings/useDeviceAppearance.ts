import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  appearanceKey, appliedPageSize, appliedTheme, decodeAppearance, defaultAppearance, minimumPageSize,
  phoneAppearanceQuery, themeLabels, validPageSize, validTheme, type DeviceAppearance,
} from "./deviceAppearance";

export type AppearanceStorage = Pick<Storage, "getItem" | "setItem">;
type StorageProvider = () => AppearanceStorage;
type Feedback = { kind: "success"; words: string } | { kind: "failure" } | null;

const browserStorage: StorageProvider = () => window.localStorage;
const darkQuery = "(prefers-color-scheme: dark)";
const profile = "literary";

function signal(query: string): MediaQueryList | undefined {
  try { return window.matchMedia?.(query); } catch { return undefined; }
}

function useMediaFlag(query: string): boolean {
  const [on, setOn] = useState(() => signal(query)?.matches === true);
  useEffect(() => {
    const port = signal(query);
    if (!port) return;
    function update() { setOn(port?.matches === true); }
    try { port.addEventListener?.("change", update); } catch { /* No working signal. */ }
    update();
    return () => { try { port.removeEventListener?.("change", update); } catch { /* Disposed. */ } };
  }, [query]);
  return on;
}

export function useDeviceAppearance(storage: StorageProvider = browserStorage) {
  const [settings, setSettings] = useState<DeviceAppearance>(() => {
    try { return decodeAppearance(storage().getItem(appearanceKey)); }
    catch { return defaultAppearance(); }
  });
  const current = useRef(settings);
  const failed = useRef(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const phone = useMediaFlag(phoneAppearanceQuery);
  const dark = useMediaFlag(darkQuery);
  const theme = appliedTheme(settings.theme, dark);
  const size = appliedPageSize(settings.pageSize, phone, profile);
  const minimum = minimumPageSize(phone, profile);

  // Restore the pre-existing attribute only if this shell retains ownership.
  useLayoutEffect(() => {
    const root = document.documentElement;
    const old = root.getAttribute("data-theme");
    root.setAttribute("data-theme", theme);
    return () => {
      if (root.getAttribute("data-theme") !== theme) return;
      if (old === null) root.removeAttribute("data-theme");
      else root.setAttribute("data-theme", old);
    };
  }, [theme]);

  function store(value: DeviceAppearance, words: string) {
    try {
      storage().setItem(appearanceKey, JSON.stringify(value));
      failed.current = false;
      setFeedback({ kind: "success", words });
    } catch {
      failed.current = true;
      setFeedback({ kind: "failure" });
    }
  }

  function change(value: DeviceAppearance, words: string) {
    current.current = value;
    setSettings(value);
    store(value, words);
  }

  function chooseTheme(input: unknown) {
    if (!validTheme(input) || current.current.theme === input) return;
    change({ ...current.current, theme: input }, "Theme set to " + themeLabels[input] + " on this device.");
  }
  function chooseSize(input: unknown) {
    if (!(input === null || (validPageSize(input) && input >= minimum)) || current.current.pageSize === input) return;
    change({ ...current.current, pageSize: input }, input === null
      ? "Page size set to the profile default on this device."
      : "Page size set to " + input + " px on this device.");
  }
  function retry() { if (failed.current) store(current.current, "Appearance saved on this device."); }
  function clearSuccess() { setFeedback(old => old?.kind === "success" ? null : old); }

  return { settings, theme, size, minimum, profile, feedback, chooseTheme, chooseSize, retry, clearSuccess };
}

export type DeviceAppearancePort = ReturnType<typeof useDeviceAppearance>;
