import type { PipelineStage } from "../lib/api";

const STAGES: { id: PipelineStage; label: string }[] = [
  { id: "new", label: "New" },
  { id: "contacted", label: "Contacted" },
  { id: "interested", label: "Interested" },
  { id: "waiting", label: "Waiting" },
  { id: "confirmed", label: "Confirmed" },
];

export function StageBar({ values }: { values: Record<PipelineStage, number> & { other?: number } }) {
  const stages: { id: PipelineStage | "other"; label: string; value: number }[] =
    STAGES.map(({ id, label }) => ({ id, label, value: values[id] }));
  if (values.other) stages.push({ id: "other", label: "Other", value: values.other });
  return (
    <>
      <div className="stage-bar" aria-hidden="true">
        {stages.filter(({ value }) => value > 0).map(({ id, value }) =>
          <span key={id} className={`segment ${id}`} style={{ flexGrow: value }} />)}
      </div>
      <ul className="stage-legend">
        {stages.map(({ id, label, value }) => (
          <li key={id}><span className={`segment ${id}`} aria-hidden="true" />{label}<b>{value}</b></li>
        ))}
      </ul>
    </>
  );
}

export function Sparkline({ values }: { values: (number | null)[] }) {
  const points = values.flatMap((value) => value === null ? [] : [value]);
  if (points.length < 2) return null;
  const min = Math.min(...points);
  const range = Math.max(...points) - min;
  const x = (i: number) => i * 120 / (values.length - 1);
  const y = (value: number) => range ? 30 - (value - min) * 26 / range : 17;
  const trace = values.map((value, i) => value === null ? ""
    : `${i === 0 || values[i - 1] === null ? "M" : "L"}${x(i)},${y(value)}`).join(" ");
  return (
    <svg className="sparkline" viewBox="0 0 120 34" preserveAspectRatio="none" aria-hidden="true">
      <path d={trace} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      {values.map((value, i) => value !== null && (values[i - 1] ?? null) === null && (values[i + 1] ?? null) === null
        ? <circle key={i} cx={x(i)} cy={y(value)} r="1.5" fill="currentColor" /> : null)}
    </svg>
  );
}
