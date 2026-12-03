import { deriveWordView, type DiffView } from "./compareWordView";

type Job = { job: number; bodyA: string; bodyB: string };
const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<Job>) => void) | null;
  postMessage(value: { job: number; view: DiffView }): void;
};
scope.onmessage = ({ data }) => {
  scope.postMessage({ job: data.job, view: deriveWordView(data.bodyA, data.bodyB) });
};
