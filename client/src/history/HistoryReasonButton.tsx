import { useCallback, useId, useRef, type ComponentPropsWithoutRef, type MutableRefObject } from "react";
import { ReasonTooltip } from "../components/ReasonTooltip";
import { copy } from "../copy";

type ReasonKey = `history.reason.${"labelMutating"|"labelChecking"|"labelUnconfirmed"|"restore"|"naming"|"openNaming"}`;
type Action = "open"|"form"|"label"|"check";
type State = {label: "idle"|"mutating"|"checking"|"unconfirmed"; restore: boolean; naming: "editing"|"pending"|"settled"|null};
const labelReasons = {idle: null, mutating: "history.reason.labelMutating", checking: "history.reason.labelChecking",
  unconfirmed: "history.reason.labelUnconfirmed"} as const;

// Presentation only. Each caller passes its existing inert predicate.
export function historyReason(action: Action, inert: boolean, state: State): ReasonKey|null {
  if (!inert) return null;
  if (action === "form") return state.naming === "pending" ? "history.reason.naming" : null;
  if (action === "check") return state.label === "checking" ? "history.reason.labelChecking" : null;
  const label = labelReasons[state.label];
  if (label) return label;
  if (state.restore) return "history.reason.restore";
  if (state.naming === "pending") return "history.reason.naming";
  return state.naming === "settled" || (action === "label" && state.naming === "editing")
    ? "history.reason.openNaming" : null;
}

type Props = ComponentPropsWithoutRef<"button"> & {
  reason: ReasonKey|null; reasonGroup: string; focusRef?: MutableRefObject<HTMLButtonElement|null>;
};
export function HistoryReasonButton({ reason, reasonGroup, focusRef, children, ...button }: Props) {
  const id = useId();
  const anchor = useRef<HTMLButtonElement|null>(null);
  const attach = useCallback((node: HTMLButtonElement|null) => {
    anchor.current = node;
    if (focusRef) focusRef.current = node;
  }, [focusRef]);
  return <>
    <button {...button} ref={attach} aria-describedby={reason ? id : undefined}>{children}</button>
    {reason && <ReasonTooltip active anchor={anchor} reason={copy[reason]} descriptionId={id} group={reasonGroup} />}
  </>;
}
