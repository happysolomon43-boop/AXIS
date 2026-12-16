import { useId, useLayoutEffect, useRef, useState } from "react";

export function CommandsPalette({ onDismiss, onSettings }: {
  onDismiss: () => void;
  onSettings: () => boolean;
}) {
  const host = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const labelId = useId();
  const fieldId = useId();
  const [query, setQuery] = useState("");
  const match = "settings".includes(query.trim().toLowerCase());
  function invoke() { if (match && !onSettings()) onDismiss(); }
  useLayoutEffect(() => {
    const dialog = host.current;
    if (!dialog) return;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    field.current?.focus({ preventScroll: true });
    return () => {
      if (typeof dialog.close === "function" && dialog.open) dialog.close();
      else dialog.removeAttribute("open");
    };
  }, []);
  return <dialog ref={host} aria-labelledby={labelId} className="ax-commands" data-surface="commands"
    onCancel={event => { event.preventDefault(); onDismiss(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const box = event.currentTarget.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onDismiss();
    }}
    onKeyDown={event => {
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
      if (event.key === "Tab") {
        const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("input,button"));
        const first = controls[0], last = controls.at(-1);
        if (event.shiftKey && event.target === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && event.target === last) { event.preventDefault(); first?.focus(); }
      }
      if (event.key === "Escape") { event.preventDefault(); onDismiss(); }
      if (event.key === "Enter" && event.target === field.current) { event.preventDefault(); invoke(); }
    }}>
    <h2 id={labelId}>Commands</h2>
    <label htmlFor={fieldId}>Find a command</label>
    <input ref={field} id={fieldId} value={query} onChange={event => setQuery(event.target.value)} autoComplete="off" />
    {match ? <button type="button" className="ax-button ax-button--quiet" onClick={invoke}>Settings</button>
      : <p role="status">No matching commands.</p>}
  </dialog>;
}
