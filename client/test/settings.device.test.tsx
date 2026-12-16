import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { appearanceKey, appliedPageSize, appliedTheme, decodeAppearance } from "../src/settings/deviceAppearance";
import { useDeviceAppearance } from "../src/settings/useDeviceAppearance";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("device appearance admission", () => {
  test("defaults atomically, bounds input, and retains desired size under media clamp", () => {
    for (const raw of [null, "", "{}", '{"theme":"Verdant","pageSize":23}', '{"theme":"dark","pageSize":22.1}',
      '{"theme":"sepia","pageSize":29}', '{"theme":"light","pageSize":14,"owner":"x"}', "x".repeat(257)]) {
      expect(decodeAppearance(raw)).toEqual({ theme: "light", pageSize: null });
    }
    const saved = decodeAppearance('{"theme":"match_system","pageSize":14}');
    expect(appliedTheme(saved.theme,true)).toBe("dark");
    expect(appliedTheme(saved.theme,false)).toBe("light");
    expect(appliedPageSize(saved.pageSize,true,"literary")).toBe(18);
    expect(appliedPageSize(saved.pageSize,false,"literary")).toBe(14);
    expect(appliedPageSize(null,true,"modern")).toBe(17);
  });

  test("recovers prior bytes on a refused write, updates the session, and persists only explicit retry", () => {
    const original = '{"theme":"light","pageSize":null}';
    let saved = original;
    let works = false;
    const storage = () => ({
      getItem: vi.fn(() => saved),
      setItem: (key: string, value: string) => { expect(key).toBe(appearanceKey); if (!works) throw new Error("full"); saved = value; },
    });
    const first = renderHook(() => useDeviceAppearance(storage));
    act(() => first.result.current.chooseTheme("sepia"));
    expect(first.result.current.theme).toBe("sepia");
    expect(first.result.current.feedback?.kind).toBe("failure");
    expect(saved).toBe(original);
    first.unmount();
    const second = renderHook(() => useDeviceAppearance(storage));
    expect(second.result.current.theme).toBe("light");
    act(() => { second.result.current.chooseTheme("dark"); second.result.current.chooseSize(22); });
    expect(second.result.current.theme).toBe("dark");
    expect(saved).toBe(original);
    works = true;
    act(() => second.result.current.retry());
    expect(saved).toBe('{"theme":"dark","pageSize":22}');
    expect(second.result.current.feedback).toEqual({ kind: "success", words: "Appearance saved on this device." });
  });

  test("OS and narrow width observations do not write device state and clean up listeners", () => {
    const system = new EventTarget() as EventTarget & { matches: boolean };
    const width = new EventTarget() as EventTarget & { matches: boolean };
    system.matches = false; width.matches = false;
    const dispose = vi.spyOn(system, "removeEventListener");
    vi.stubGlobal("matchMedia", (q: string) => q.includes("prefers-color") ? system : width);
    const setItem = vi.fn();
    const { result, unmount } = renderHook(() => useDeviceAppearance(() => ({
      getItem: () => '{"theme":"match_system","pageSize":14}', setItem,
    })));
    expect(result.current.theme).toBe("light");
    act(() => { system.matches = true; system.dispatchEvent(new Event("change")); });
    expect(result.current.theme).toBe("dark");
    act(() => { width.matches = true; width.dispatchEvent(new Event("change")); });
    expect(result.current.size).toBe(18);
    expect(result.current.settings.pageSize).toBe(14);
    act(() => result.current.chooseSize(14));
    expect(setItem).not.toHaveBeenCalled();
    unmount();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });
});
