import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { ChevronGlyph } from "../glyphs";
import { themeLabels, type ThemeChoice } from "./deviceAppearance";
import type { DeviceAppearancePort } from "./useDeviceAppearance";
import "./settings.css";

const scopes = ["All", "This device", "This account", "This Series", "This Book"] as const;
const themes = Object.keys(themeLabels) as ThemeChoice[];

export function SettingsPage({ chapterTitle, returnLabel, appearance, onReturn }: {
  chapterTitle: string;
  returnLabel: string;
  appearance: DeviceAppearancePort;
  onReturn: () => void;
}) {
  const [scope, setScope] = useState<(typeof scopes)[number]>("All");
  const [group, setGroup] = useState("Page");
  const returnLink = useRef<HTMLAnchorElement>(null);
  const titleId = useId();
  const pageId = useId();
  const deviceId = useId();
  const sizeHint = useId();
  const themeHint = useId();
  const sizeId = useId();
  const themeId = useId();
  const renderRows = scope === "All" || scope === "This device";
  const size = appearance.settings.pageSize === null ? "" : String(appearance.size);
  useLayoutEffect(() => { returnLink.current?.focus({ preventScroll: true }); }, []);

  function keyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.target instanceof HTMLSelectElement && globalThis.CSS?.supports?.("selector(select:open)") &&
        event.target.matches(":open")) return;
    event.preventDefault();
    onReturn();
  }

  function visit(event: React.MouseEvent<HTMLAnchorElement>, id: string, name: string) {
    event.preventDefault();
    setGroup(name);
    const heading = document.getElementById(id);
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView?.({ block: "nearest" });
  }

  return <section className="ax-settings" data-surface="settings" aria-labelledby={titleId} onKeyDown={keyDown}>
    <header className="ax-settings__header">
      <a href="#axis-draft" ref={returnLink} className="ax-settings__return" aria-label={returnLabel}
        onClick={event => {
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault(); onReturn();
        }}>
        <ChevronGlyph size={16} direction="left" />
        <span className="ax-settings__return-wide">{returnLabel}</span>
        <span className="ax-settings__return-narrow">Back{chapterTitle && <small>{chapterTitle}</small>}</span>
      </a>
      <h1 id={titleId}>Settings</h1>
    </header>
    <div className="ax-settings__body">
      <div role="group" aria-label="Settings scope" className="ax-settings__filters">
        {scopes.map(item => <button key={item} type="button" className="ax-button ax-button--quiet"
          aria-pressed={scope === item} onClick={() => setScope(item)}>{item}</button>)}
      </div>
      {renderRows ? <div className="ax-settings__groups">
        <nav aria-label="Settings groups" className="ax-settings__nav">
          <a href={"#" + pageId} aria-current={group === "Page" ? "location" : undefined}
            onClick={event => visit(event, pageId, "Page")}>Page</a>
          <a href={"#" + deviceId} aria-current={group === "This device" ? "location" : undefined}
            onClick={event => visit(event, deviceId, "This device")}>This device</a>
        </nav>
        <div className="ax-settings__sections">
          <section aria-labelledby={pageId}>
            <h2 id={pageId} tabIndex={-1}>Page</h2>
            <div className="ax-settings__row">
              <div><label htmlFor={sizeId}>Page size</label>
                <p id={sizeHint}>Changes the size of text on this device.</p></div>
              <select id={sizeId} aria-describedby={sizeHint} value={size}
                onChange={event => appearance.chooseSize(event.currentTarget.value === "" ? null : Number(event.currentTarget.value))}>
                <option value="">Use profile default</option>
                {Array.from({ length: 29 - appearance.minimum }, (_, i) => i + appearance.minimum).map(value =>
                  <option key={value} value={value}>{value} px</option>)}
              </select>
              <span className="ax-settings__scope">this device</span>
            </div>
          </section>
          <section aria-labelledby={deviceId}>
            <h2 id={deviceId} tabIndex={-1}>This device</h2>
            <div className="ax-settings__row">
              <div><label htmlFor={themeId}>Theme</label>
                <p id={themeHint}>Changes the page and interface colours on this device.</p></div>
              <select id={themeId} value={appearance.settings.theme} aria-describedby={themeHint}
                onChange={event => appearance.chooseTheme(event.currentTarget.value)}>
                {themes.map(choice => <option key={choice} value={choice}>{themeLabels[choice]}</option>)}
              </select>
              <span className="ax-settings__scope">this device</span>
              <p className="ax-leaf ax-settings__specimen" data-part="theme-specimen" data-profile={appearance.profile}
                data-theme={appearance.theme} style={{ "--ax-page-size": Math.min(19, appearance.size) + "px" } as CSSProperties}>
                She did not run. She had never learned.
              </p>
            </div>
          </section>
        </div>
      </div> : <p role="status">No settings in this scope.</p>}
      {appearance.feedback?.kind === "failure" ? <div className="ax-settings__feedback">
        <p role="alert">Changed for this session. This device couldn’t save the setting.</p>
        <button className="ax-button ax-button--quiet" type="button" onClick={appearance.retry}>Retry</button>
      </div> : appearance.feedback?.kind === "success" && <p role="status" className="ax-settings__feedback">{appearance.feedback.words}</p>}
    </div>
  </section>;
}
