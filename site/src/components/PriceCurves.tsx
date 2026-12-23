'use client';
import { useMemo, useState } from 'react';
import { calculatePriceCurve, type PriceModel } from '../../../src/price';
import type { NormalizedOption } from '../../../src/types';
import { blackScholes, calculatePnLCurve } from '../examples/pnl/floe';
import { DAY, exampleData } from '../examples/pnl/strategies';
import { colors, money, signed } from '../examples/pnl/chart';
import { useWidth } from '../examples/pnl/react';

const models = ['lognormal', 'gaussian', 'implied'] as const;
const ink = { lognormal: colors.lines[0], gaussian: colors.lines[1], implied: '#00796b' };
const asOf = Date.UTC(2026, 0, 5);
function scenario(spot: number, days: number, vol: number, drift: number, strategy: number) {
  const { market, strategies } = exampleData(asOf, spot);
  const evaluationTimestamp = asOf + days * DAY,
    timeToExpiry = days / 365,
    volatility = vol / 100;
  const premium = (strike: number, optionType: 'call' | 'put', sigma: number) =>
    blackScholes({
      spot,
      strike,
      optionType,
      volatility: sigma,
      timeToExpiry,
      riskFreeRate: market.riskFreeRate,
      dividendYield: market.dividendYield,
    });
  // Mix two Black–Scholes chains with the same forward to give the example heavier tails.
  const quote = (strike: number, type: 'call' | 'put') =>
    0.8 * premium(strike, type, 0.85 * volatility) + 0.2 * premium(strike, type, 1.5 * volatility);
  const width = volatility * Math.sqrt(timeToExpiry);
  const strikeAt = (z: number) => spot * Math.exp(z * width);
  const callOptions: NormalizedOption[] = Array.from({ length: 241 }, (_, i) => {
    const strike = strikeAt((i - 120) / 20),
      mark = quote(strike, 'call');
    return {
      strike,
      optionType: 'call',
      underlying: 'AAPL',
      occSymbol: 'DEMO-C' + i,
      expirationTimestamp: evaluationTimestamp,
      expiration: new Date(evaluationTimestamp).toISOString(),
      timestamp: asOf,
      bid: mark,
      ask: mark,
      mark,
      last: mark,
      bidSize: 1,
      askSize: 1,
      openInterest: 0,
      volume: 0,
      impliedVolatility: volatility,
    };
  });
  const choices = strategies.filter((s) =>
    s.position.legs.every((l) => l.type === 'stock' || l.expirationTimestamp === asOf + 7 * DAY),
  );
  const position = choices[strategy].position;
  const legs = position.legs.map((l) =>
    l.type === 'stock'
      ? l
      : {
          ...l,
          expirationTimestamp: evaluationTimestamp,
          impliedVolatility: volatility,
          entryPrice: quote(l.strike, l.optionType),
        },
  );
  const range = Math.max(0.12, 3.6 * width + Math.abs((drift / 100) * timeToExpiry));
  const pnl = calculatePnLCurve(
    { ...position, legs },
    { ...market, ivSurfaces: undefined },
    {
      evaluationTimestamp,
      priceRange: { min: spot * Math.max(0.01, 1 - range), max: spot * Math.exp(range), points: 401 },
    },
  );
  const shared = { evaluationTimestamp, spots: pnl.points.map((p) => p.spot) };
  const curves = models.map((kind) =>
    kind === 'implied'
      ? calculatePriceCurve(market, { ...shared, model: { kind, callOptions } })
      : calculatePriceCurve(market, { ...shared, volatility, model: { kind, drift: drift / 100 } }),
  );
  return { choices, pnl, curves };
}

export function PriceCurves() {
  const [spot, setSpot] = useState(200),
    [days, setDays] = useState(30),
    [vol, setVol] = useState(25),
    [drift, setDrift] = useState(0),
    [strategy, setStrategy] = useState(2);
  const [model, setModel] = useState<PriceModel['kind']>('lognormal'),
    [compare, setCompare] = useState(false),
    [bands, setBands] = useState(true),
    [focus, setFocus] = useState<number | null>(null);
  const { choices, pnl, curves } = useMemo(
    () => scenario(spot, days, vol, drift, strategy),
    [spot, days, vol, drift, strategy],
  );
  const selected = curves[models.indexOf(model)],
    shown = compare ? curves : [selected];
  const [ref, width] = useWidth<HTMLDivElement>(),
    w = Math.max(300, width ?? 600),
    left = 51,
    right = w - 65,
    top = 24,
    bottom = 284;
  const { min, max } = pnl.priceRange;
  const x = (v: number) => left + ((v - min) / (max - min)) * (right - left);
  const peak = Math.max(...shown.flatMap((c) => c.points.map((p) => p.density)));
  const profits = pnl.points.map((p) => p.pnl),
    low = Math.min(0, ...profits),
    high = Math.max(0, ...profits);
  const y = (v: number) => bottom - ((bottom - top) * (v - low)) / (high - low || 1);
  const dy = (v: number) => bottom - ((bottom - top) * v) / peak;
  const idx = pnl.points.reduce(
    (best, p, i) => (Math.abs(p.spot - (focus ?? spot)) < Math.abs(pnl.points[best].spot - (focus ?? spot)) ? i : best),
    0,
  );
  const point = pnl.points[idx];
  const controls = [
    ['Spot ($)', spot, setSpot, 100, 400],
    ['Volatility (%)', vol, setVol, 10, 60],
    ['Days', days, setDays, 1, 90],
    ['Drift (%)', drift, setDrift, -20, 20],
  ] as const;
  const intervals = Object.values(selected.expectedMoves);
  return (
    <section className="mt-6 space-y-4 text-sm">
      <div className="grid grid-cols-2 gap-3">
        <label>
          Distribution
          <select
            className="block w-full rounded border p-2 capitalize"
            value={model}
            onChange={(e) => setModel(e.target.value as typeof model)}
          >
            {models.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        <label>
          Strategy
          <select
            className="block w-full rounded border p-2"
            value={strategy}
            onChange={(e) => setStrategy(+e.target.value)}
          >
            {choices.map((s, i) => (
              <option key={s.name} value={i}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        {controls.map(([label, value, set, min, max]) => (
          <label key={label}>
            {label} <strong>{value}</strong>
            <input
              className="block w-full"
              type="range"
              min={min}
              max={max}
              value={value}
              disabled={label === 'Drift (%)' && model === 'implied' && !compare}
              onChange={(e) => set(+e.target.value)}
            />
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-4">
        {([
          ['Compare all', compare, setCompare],
          ['Expected moves', bands, setBands],
        ] as const).map(([label, v, set]) => (
          <label key={label}>
            <input type="checkbox" checked={v} onChange={() => set(!v)} />{' '}
            {label}
          </label>
        ))}
      </div>
      <div ref={ref}>
        <svg
          className="w-full touch-pan-y"
          viewBox={'0 0 ' + w + ' 320'}
          tabIndex={0}
          aria-label="Terminal density and expiration P&L. Use left and right arrows to inspect prices."
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setFocus(min + ((((e.clientX - r.left) * w) / r.width - left) / (right - left)) * (max - min));
          }}
          onKeyDown={(e) => {
            if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
              e.preventDefault();
              setFocus(pnl.points[idx + (e.key === 'ArrowLeft' ? -1 : 1)]?.spot ?? point.spot);
            }
          }}
        >
          {bands &&
            intervals.map((b, i) => (
              <rect
                key={i}
                x={x(Math.max(min, b.lower))}
                width={Math.max(0, x(Math.min(max, b.upper)) - x(Math.max(min, b.lower)))}
                y={top}
                height={bottom - top}
                fill={ink[model]}
                opacity=".08"
              />
            ))}
          <g fontSize="11" fill="#475569">
            <text x={left} y={13}>
              Density / $
            </text>
            <text x={right} y={13} textAnchor="end">
              P&amp;L ($)
            </text>
            {Array.from({ length: 5 }, (_, i) => {
              const t = i / 4,
                h = dy(t * peak);
              return (
                <g key={i}>
                  <line x1={left} x2={right} y1={h} y2={h} stroke="#cbd5e1" />
                  <text x={left - 5} y={h + 4} textAnchor="end">
                    {(peak * t).toFixed(4)}
                  </text>
                  <text x={right + 5} y={h + 4}>
                    {Math.round(low + t * (high - low))}
                  </text>
                  <text x={x(min + t * (max - min))} y={304} textAnchor="middle">
                    {(min + t * (max - min)).toFixed(1)}
                  </text>
                </g>
              );
            })}
          </g>
          <line x1={left} x2={right} y1={y(0)} y2={y(0)} stroke={colors.flat} />
          <polyline
            fill="none"
            stroke="#111827"
            strokeWidth={2}
            strokeDasharray="6 4"
            points={pnl.points.map((p) => x(p.spot) + ',' + y(p.pnl)).join(' ')}
          />
          {shown.map((c) => (
            <polyline
              key={c.model}
              fill="none"
              stroke={ink[c.model]}
              strokeWidth={2.2}
              points={c.points.map((p) => x(p.spot) + ',' + dy(p.density)).join(' ')}
            />
          ))}
          <line x1={x(point.spot)} x2={x(point.spot)} y1={top} y2={bottom} stroke="#334155" />
          {shown.map((c) => (
            <circle key={c.model} cx={x(point.spot)} cy={dy(c.points[idx].density)} r={4} fill={ink[c.model]} />
          ))}
        </svg>
        <div role="tooltip" className="rounded bg-slate-50 p-3 tabular-nums">
          Price {money(point.spot)} · P&amp;L {signed(point.pnl)}
          {shown.map((c) => (
            <div key={c.model} style={{ color: ink[c.model] }} className="capitalize">
              {c.model} · density {c.points[idx].density.toFixed(5)} · CDF {(100 * c.points[idx].cdf).toFixed(2)}%
            </div>
          ))}
        </div>
      </div>
      <p>
        Mean {money(selected.mean)} · Median {money(selected.median)} · SD {money(selected.standardDeviation)} · In view{' '}
        {(100 * selected.coveredProbability).toFixed(2)}%
      </p>
      {bands && (
        <div className="flex flex-wrap gap-3">
          {intervals.map((b, i) => (
            <span key={i}>
              {i + 1}σ {money(b.lower)} – {money(b.upper)}
            </span>
          ))}
        </div>
      )}
      <p className="text-gray-600">
        Illustrative premiums and calls mix two Black–Scholes volatilities (85% and 150% of the slider value, weighted
        80/20). Drift affects only Gaussian and lognormal curves. The implied curve is risk-neutral and limited to the
        synthetic strike range. Missing tails can distort the outer intervals.
      </p>
    </section>
  );
}
