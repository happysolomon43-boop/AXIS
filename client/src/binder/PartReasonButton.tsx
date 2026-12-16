import { useId, useRef, type ComponentPropsWithoutRef } from "react";
import { ReasonTooltip } from "../components/ReasonTooltip";

type Notice = { id: string; text: string };
export function partReasonBinding(live: boolean, reason: string | null, tipId: string, notice?: Notice) {
  if (!live || !reason) return null;
  return { reason, descriptionId: notice?.text === reason ? notice.id : tipId };
}

type Props = ComponentPropsWithoutRef<"button"> & {
  live: boolean; reason: string | null; notice?: Notice; reasonGroup: string;
};

// Projection only. Callers keep their existing action and disabled predicates.
export function PartReasonButton({ live, reason, notice, reasonGroup, children, ...button }: Props) {
  const tipId = useId();
  const anchor = useRef<HTMLButtonElement>(null);
  const binding = partReasonBinding(live, reason, tipId, notice);
  return <>
    <button {...button} ref={anchor} aria-describedby={binding?.descriptionId}>{children}</button>
    {binding && <ReasonTooltip active anchor={anchor} group={reasonGroup}
      descriptionId={tipId} reason={binding.reason} />}
  </>;
}
