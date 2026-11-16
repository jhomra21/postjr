const WIDTH = 96
const HEIGHT = 28
const PAD = 3

/**
 * A series as a line with a dot on its last value, scaled to its own range (a flat series sits mid-height). It carries no axes: the
 * numbers beside it say the first and last values. `label` is what a screen reader hears.
 */
export const Sparkline = (props: { readonly values: ReadonlyArray<number>; readonly label: string; readonly class?: string }) => {
  const points = () => {
    const low = Math.min(...props.values)
    const span = Math.max(...props.values) - low
    const step = props.values.length > 1 ? (WIDTH - 2 * PAD) / (props.values.length - 1) : 0

    return props.values.map((n, i) => [PAD + i * step, span === 0 ? HEIGHT / 2 : HEIGHT - PAD - ((n - low) / span) * (HEIGHT - 2 * PAD)] as const)
  }

  const last = () => points().at(-1)!

  return (
    <svg class={`shrink-0 text-primary ${props.class ?? ""}`} width={WIDTH} height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={props.label}>
      <path d={points().map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ")} fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx={last()[0]} cy={last()[1]} r="2.5" fill="currentColor" />
    </svg>
  )
}
