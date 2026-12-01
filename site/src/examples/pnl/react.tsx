import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PnLCurveResult } from './floe';
import type { Dataset } from './strategies';
import {
  baseline,
  describeQuote,
  models,
  referenceLabel,
  selectedCurve,
  selectStrategy,
  sliders,
  summary,
  toSeries,
} from './model';
import type { Controls } from './model';
import { chart, viewBoxX } from './chart';
import type { ChartOptions, Mark, Series } from './chart';

const draw = (marks: Mark[]) =>
  marks.map(({ tag: Tag, attrs, text }, i) => (
    <Tag key={i} {...attrs}>
      {text}
    </Tag>
  ));

/** An element's rendered width in CSS pixels, measured before paint and kept current on resize. */
export function useWidth<T extends Element>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState<number>();
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setWidth(Math.round(element.getBoundingClientRect().width));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** A chart with a hover line and label window. With focus, arrow keys move the line. */
export function Plot({ series, ...options }: { series: Series[] } & Omit<ChartOptions, 'width'>) {
  const [figure, width] = useWidth<HTMLElement>();
  const { reference, xLabel, yLabel, pnl, format } = options;
  const c = useMemo(
    () => chart(series, { reference, xLabel, yLabel, pnl, format, width }),
    [series, reference, xLabel, yLabel, pnl, format, width]
  );
  const [active, setActive] = useState<number | null>(null);
  const track = (e: React.PointerEvent<SVGSVGElement>) =>
    setActive(c.nearest(viewBoxX(e.currentTarget, e.clientX)));
  return (
    <figure ref={figure}>
      <svg
        role="img"
        aria-label={series.map((s) => s.label).join(', ')}
        viewBox={`0 0 ${c.width} ${c.height}`}
        width="100%"
        tabIndex={0}
        style={{ touchAction: 'pan-y' }}
        onPointerMove={track}
        onPointerDown={track}
        // A lifted finger also "leaves", so touch keeps the label until focus moves elsewhere.
        onPointerLeave={(e) => e.pointerType !== 'touch' && setActive(null)}
        // Keep the focus ring for keyboard users. A click or tap shouldn't outline the chart.
        onFocus={(e) => {
          e.currentTarget.style.outline = e.currentTarget.matches(':focus-visible') ? '' : 'none';
        }}
        onBlur={() => setActive(null)}
        onKeyDown={(e) => {
          const next = c.key(active, e.key);
          if (next === undefined) return;
          e.preventDefault();
          setActive(next);
        }}
      >
        {draw(c.marks)}
        {active !== null && draw(c.hover(active))}
      </svg>
      <figcaption>
        {c.legend.map((entry) => (
          <span key={entry.label} style={{ marginRight: '1em', whiteSpace: 'nowrap' }}>
            {entry.colors.map((color) => (
              <span key={color} style={{ color }}>
                ━
              </span>
            ))}{' '}
            {entry.label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
export function Stats({ curve }: { curve: PnLCurveResult }) {
  return (
    <>
      {summary(curve).map(({ label, value, color }) => (
        <div key={label}>
          {color && <span style={{ color }}>● </span>}
          {label}: {value}
        </div>
      ))}
    </>
  );
}
/** The React simulator. `data` comes from `loadExampleData()`. */
export default function Simulator({ data }: { data: Dataset }) {
  const [c, set] = useState<Controls>(baseline);
  const s = useMemo(() => selectStrategy(data, c.strategy), [data, c.strategy]);
  const curve = useMemo(() => selectedCurve(s, c), [s, c]);
  const series = useMemo(
    () => [toSeries('Selected scenario', curve), toSeries(referenceLabel(s), s.reference)],
    [s, curve]
  );
  return (
    <section aria-label="React P&L simulator">
      <label>
        Strategy{' '}
        <select value={c.strategy} onChange={(e) => set({ ...baseline, strategy: e.target.value })}>
          {data.strategies.map((s) => (
            <option key={s.position.id} value={s.position.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>{' '}
      <label>
        Volatility model{' '}
        <select value={c.model} onChange={(e) => set({ ...c, model: e.target.value as Controls['model'] })}>
          {models.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </label>
      {sliders(s.days, c).map((v) => (
        <div key={v.key}>
          <label>
            {v.name}{' '}
            <input
              type="range"
              min={v.min}
              max={v.max}
              step={v.step}
              disabled={v.disabled}
              value={c[v.key]}
              onChange={(e) => set({ ...c, [v.key]: Number(e.target.value) })}
            />{' '}
            {c[v.key]}
          </label>
        </div>
      ))}
      <button type="button" onClick={() => set({ ...baseline, strategy: c.strategy })}>
        Reset assumptions
      </button>
      <p>
        {describeQuote(data.quote)} · {s.days - c.days} days remaining · IV shift {(c.shift * 100).toFixed(0)}{' '}
        points
      </p>
      <Plot series={series} reference={data.market.spot} />
      <Stats curve={curve} />
    </section>
  );
}
