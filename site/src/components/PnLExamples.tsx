'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { DAY, loadExampleData } from '../examples/pnl/strategies';
import type { Dataset } from '../examples/pnl/strategies';
import { describeQuote, money, referenceLabel, selectStrategy, summary, toSeries } from '../examples/pnl/model';
import type { Selection } from '../examples/pnl/model';
import { Plot, Stats, useWidth, default as Simulator } from '../examples/pnl/react';
import { mountSimulator } from '../examples/pnl/vanilla';
import { colors, priceLabel, signed, tone, tooltip, viewBoxWidth } from '../examples/pnl/chart';
import type { Mark } from '../examples/pnl/chart';
import type { PnLCurveResult, PnLScenario, PnLSurfaceResult } from '../../../src/pnl';

// Docs-site styling for native controls. The standalone simulator sources stay unstyled.
const controls =
  '[&_button]:rounded [&_button]:border [&_button]:border-gray-300 [&_button]:bg-white [&_button]:px-3 [&_button]:py-1 [&_button]:text-sm hover:[&_button]:bg-gray-50 ' +
  '[&_select]:rounded [&_select]:border [&_select]:border-gray-300 [&_select]:bg-white [&_select]:px-2 [&_select]:py-1 [&_select]:text-sm ' +
  '[&_summary]:cursor-pointer [&_input[type=range]]:align-middle';
const percent = (v: number) => v.toFixed(1) + '%';
const draw = (marks: Mark[]) => marks.map(({ tag: Tag, attrs, text }, i) => <Tag key={i} {...attrs}>{text}</Tag>);

function mix(hex: string, t: number) {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16);
    return Math.round(255 + (c - 255) * t);
  };
  return `rgb(${channel(0)},${channel(1)},${channel(2)})`;
}

function Heatmap({ surface, label, reference }: { surface: PnLSurfaceResult; label: string; reference: number }) {
  const { width: columns, height: rows, minPnL, maxPnL, x, y } = surface;
  const [figure, measured] = useWidth<HTMLElement>();
  const [cell, setCell] = useState<number | null>(null);
  // Same sizing rule as the line charts: one to one on phones, so the labels keep their size.
  const width = viewBoxWidth(measured),
    height = width < 480 ? 240 : 220;
  const bounds = { left: 52, right: width - 12, top: 24, bottom: height - 56 };
  const w = (bounds.right - bounds.left) / columns,
    h = (bounds.bottom - bounds.top) / rows;
  const time = y.dimension === 'time';
  const format = (v: number) => (time ? new Date(v).toISOString().slice(5, 10) : (v * 100).toFixed(0));
  // Profits and losses get separate scales, so a small maximum loss is still visible.
  const shade = (p: number) =>
    p < 0
      ? mix(colors.loss, 0.08 + (0.72 * p) / Math.min(minPnL, -1e-9))
      : mix(colors.profit, 0.08 + (0.72 * p) / Math.max(maxPnL, 1e-9));
  const track = (e: ReactPointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const col = Math.floor((((e.clientX - box.left) / box.width) * width - bounds.left) / w);
    const fromTop = Math.floor((((e.clientY - box.top) / box.height) * height - bounds.top) / h);
    const inside = col >= 0 && col < columns && fromTop >= 0 && fromTop < rows;
    setCell(inside ? (rows - 1 - fromTop) * columns + col : null);
  };
  let hover: Mark[] = [];
  if (cell !== null) {
    const col = cell % columns,
      row = Math.floor(cell / columns),
      p = surface.pnl[cell];
    const cx = bounds.left + (col + 0.5) * w,
      cy = bounds.top + (rows - 0.5 - row) * h;
    hover = [
      { tag: 'line', attrs: { x1: cx, y1: bounds.top, x2: cx, y2: bounds.bottom, stroke: '#0f172a', strokeOpacity: 0.6 } },
      { tag: 'line', attrs: { x1: bounds.left, y1: cy, x2: bounds.right, y2: cy, stroke: '#0f172a', strokeOpacity: 0.35 } },
      { tag: 'rect', attrs: { x: cx - w / 2, y: cy - h / 2, width: w, height: h, fill: 'none', stroke: '#0f172a' } },
      ...tooltip(
        cx,
        priceLabel(x.values[col], reference),
        [
          {
            label: time ? 'Date (UTC)' : 'IV shift',
            value: time ? format(y.values[row]) : `${y.values[row] > 0 ? '+' : ''}${format(y.values[row])} pts`,
            color: '#94a3b8',
          },
          { label: 'P&L', value: signed(p), color: tone(p), tone: tone(p) },
        ],
        [cy],
        bounds
      ),
    ];
  }
  return (
    <figure ref={figure}>
      <svg
        role="img"
        aria-label={label}
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        style={{ touchAction: 'pan-y' }}
        onPointerMove={track}
        onPointerDown={track}
        onPointerLeave={(e) => e.pointerType !== 'touch' && setCell(null)}
      >
        <g shapeRendering="crispEdges">
          {Array.from(surface.pnl, (p, i) => (
            <rect
              key={i}
              x={bounds.left + (i % columns) * w}
              y={bounds.top + (rows - 1 - Math.floor(i / columns)) * h}
              width={w + 0.5}
              height={h + 0.5}
              fill={shade(p)}
            />
          ))}
        </g>
        <g fontSize="12" fill="#334155">
          <text x="8" y="14">
            {time ? 'UTC date' : 'IV shift (pts)'}
          </text>
          <text x="8" y={bounds.top + 12}>
            {format(y.values[rows - 1])}
          </text>
          <text x="8" y={bounds.bottom}>
            {format(y.values[0])}
          </text>
          <text x={bounds.left} y={bounds.bottom + 18}>
            {money(x.values[0])}
          </text>
          <text x={bounds.right} textAnchor="end" y={bounds.bottom + 18}>
            {money(x.values[columns - 1])}
          </text>
          <text x={width / 2} textAnchor="middle" y={height - 10}>
            Underlying price ($)
          </text>
        </g>
        {draw(hover)}
      </svg>
      <figcaption>
        {label} · red losses, green profits, each shaded against its own extreme · {money(minPnL)} to{' '}
        {money(maxPnL)}
      </figcaption>
    </figure>
  );
}
function Experiments({ s }: { s: Selection }) {
  const { market, prepared, priceRange } = s;
  const spots = Array.from(
    { length: 41 },
    (_, i) => priceRange.min + ((priceRange.max - priceRange.min) * i) / 40
  );
  const times = Array.from(
    { length: 13 },
    (_, i) => market.asOfTimestamp + ((prepared.earliestExpiration! - market.asOfTimestamp) * i) / 12
  );
  const shifts = Array.from({ length: 13 }, (_, i) => (i - 6) * 0.02);
  const scenarios = (cases: [string, PnLScenario][]) =>
    cases.map(([label, scenario]) =>
      toSeries(
        label,
        prepared.calculateCurve({
          spots,
          includeBreakEvens: false,
          includeStatistics: false,
          ...scenario,
        })
      )
    );
  const base = { volatilityModel: { kind: 'dynamic' as const } };
  const stress = {
    volatilityModel: { kind: 'dynamic' as const, betaReturn: -0.4, skew: -0.2, curvature: 0.6 },
    spot: market.spot * 0.94,
  };
  const legIndex = s.strategy.position.legs.findIndex((l) => l.type === 'option');
  const smiles = [base, stress].map((scenario, i) => {
    const smile = prepared.resolveSmile(legIndex, spots, scenario);
    return {
      label: i ? 'Stressed smile' : 'Reference smile',
      points: spots.map((spot, j) => ({ spot, pnl: 100 * smile.impliedVolatilities[j] })),
    };
  });
  const envelope = prepared.calculateEnvelope(
    { spots },
    shifts.map((volatilityShift) => ({ volatilityShift }))
  );
  const spotAxis = { dimension: 'spot' as const, values: spots };
  return (
    <div className="space-y-6">
      <h3>Time decay</h3>
      <Plot
        reference={market.spot}
        series={scenarios([
          ['Today', {}],
          ['Halfway', { evaluationTimestamp: times[6] }],
          [referenceLabel(s), { evaluationTimestamp: times[12] }],
        ])}
      />
      <h3>Dynamic volatility smile</h3>
      <p>
        IV of the first option leg&apos;s expiration across strikes, resolved by the same code that prices
        the scenarios. The stressed smile assumes a 6% spot drop with steeper skew and more curvature. It
        is an assumption, not a forecast.
      </p>
      <Plot
        reference={market.spot}
        series={smiles}
        xLabel="Strike ($)"
        yLabel="Annual IV (%)"
        pnl={false}
        format={percent}
      />
      <h3>Spot-volatility coupling</h3>
      <Plot
        reference={market.spot}
        series={scenarios([
          ['Constant IV', {}],
          ['Return beta −0.5', { volatilityModel: { kind: 'coupled', betaReturn: -0.5 } }],
        ])}
      />
      <h3>Volatility stress envelope</h3>
      <p>
        Lowest and highest P&amp;L across 13 IV shifts from −12 to +12 points. The shading follows the lowest
        curve, so green marks prices that stay profitable under every shift. A scenario range, not a
        confidence interval.
      </p>
      <Plot
        reference={market.spot}
        series={[envelope.minPnL, envelope.maxPnL].map((p, i) => ({
          label: i ? 'Highest P&L' : 'Lowest P&L',
          points: spots.map((spot, j) => ({ spot, pnl: p[j] })),
        }))}
      />
      <h3>Spot and time</h3>
      <Heatmap
        label="Spot/time P&L"
        reference={market.spot}
        surface={prepared.calculateSurface({ x: spotAxis, y: { dimension: 'time', values: times } })}
      />
      <h3>Spot and volatility</h3>
      <Heatmap
        label="Spot/volatility P&L"
        reference={market.spot}
        surface={prepared.calculateSurface({
          x: spotAxis,
          y: { dimension: 'volatilityShift', values: shifts },
        })}
      />
    </div>
  );
}

/** IV shifts for the sensitivity chart. IV floors at zero, so −25 points is zero IV for most legs here. */
const shifts = [0, 0.25, -0.25];
const shiftLabels = ['Baseline', 'IV +25 pts', 'IV −25 pts'];
/** The three standard calculations for one strategy: today, and today with IV 25 points higher and lower. */
function useStrategyCurves(s: Selection) {
  return useMemo(
    () => shifts.map((volatilityShift) => s.prepared.calculateCurve({ priceRange: s.priceRange, volatilityShift })),
    [s]
  );
}
function StrategyCard({ s, compact = false }: { s: Selection; compact?: boolean }) {
  const curves = useStrategyCurves(s);
  const breakEven = (curve: PnLCurveResult) => {
    const row = summary(curve)[1];
    return (
      <div className="text-sm">
        <span style={{ color: row.color }}>● </span>
        {row.label}: {row.value}
      </div>
    );
  };
  const card = (label: string, curve: PnLCurveResult) => (
    <section>
      <h3 className={compact ? 'text-base' : undefined}>{label}</h3>
      <Plot reference={s.market.spot} series={[toSeries(label, curve)]} />
      {compact ? breakEven(curve) : <Stats curve={curve} />}
    </section>
  );
  return (
    <div className={compact ? 'space-y-2' : 'space-y-6'}>
      {card(referenceLabel(s), s.reference)}
      {card('Current theoretical P&L', curves[0])}
      <section>
        <h3 className={compact ? 'text-base' : undefined}>Volatility sensitivity</h3>
        <Plot reference={s.market.spot} series={curves.map((c, i) => toSeries(shiftLabels[i], c))} />
        {!compact &&
          curves.slice(1).map((c, i) => (
            <details key={i}>
              <summary>{shiftLabels[i + 1]} statistics</summary>
              <Stats curve={c} />
            </details>
          ))}
      </section>
    </div>
  );
}
function AllStrategies({ data }: { data: Dataset }) {
  const selections = useMemo(
    () => data.strategies.map((s) => selectStrategy(data, s.position.id)),
    [data]
  );
  return (
    <div className="space-y-8">
      {selections.map((s) => (
        <section key={s.strategy.position.id}>
          <h3>
            {s.strategy.position.id} · {s.strategy.name}
          </h3>
          <p className="text-sm">
            {s.strategy.position.legs
              .map((l) =>
                l.type === 'stock'
                  ? `${l.quantity} shares at ${money(l.entryPrice)}`
                  : `${l.quantity > 0 ? '+' : ''}${l.quantity} ${l.optionType} ${l.strike} ` +
                    `exp ${new Date(l.expirationTimestamp).toISOString().slice(0, 10)} at ${money(l.entryPrice)}`
              )
              .join(' · ')}
          </p>
          <StrategyCard s={s} compact />
        </section>
      ))}
    </div>
  );
}
function Vanilla({ data }: { data: Dataset }) {
  const ref = useRef<HTMLDivElement>(null);
  // mountSimulator returns its cleanup, which stops it watching for resizes.
  useEffect(() => (ref.current ? mountSimulator(ref.current, data) : undefined), [data]);
  return <div ref={ref} aria-label="Vanilla TypeScript P&L simulator" />;
}
function StrategyGallery({ data }: { data: Dataset }) {
  const [id, setId] = useState('LC');
  const s = useMemo(() => selectStrategy(data, id), [data, id]);
  const [experiments, showExperiments] = useState(false);
  const [everything, showEverything] = useState(false);
  const timestamp = data.market.asOfTimestamp;
  const code = [
    "import { preparePnLPosition } from '@fullstackcraftllc/floe';",
    'const asOfTimestamp = Date.now();',
    'const market = { asOfTimestamp, spot: ' +
      s.market.spot +
      ', riskFreeRate: ' +
      s.market.riskFreeRate +
      ', dividendYield: ' +
      s.market.dividendYield +
      ' };',
    'const position = ' +
      JSON.stringify(s.strategy.position, null, 2).replace(
        /"expirationTimestamp": (\d+)/g,
        (_, n) => '"expirationTimestamp": asOfTimestamp + ' + (Number(n) - timestamp) / DAY + ' * 86400000'
      ) +
      ' as const;',
    'const prepared = preparePnLPosition(position, market);',
    'const expiration = prepared.calculateCurve({ evaluationTimestamp: prepared.earliestExpiration! });',
    'const current = prepared.calculateCurve();',
    'const stresses = [-0.25, 0, 0.25].map(volatilityShift => prepared.calculateCurve({ volatilityShift }));',
  ].join('\n');
  return (
    <section className="space-y-6">
      <h2>Strategy diagrams</h2>
      <label>
        Strategy{' '}
        <select value={id} onChange={(e) => setId(e.target.value)}>
          {data.strategies.map((s) => (
            <option key={s.position.id} value={s.position.id}>
              {s.position.id} · {s.name}
            </option>
          ))}
        </select>
      </label>
      <p>
        {describeQuote(data.quote)} · Reference time{' '}
        {new Date(timestamp).toISOString().slice(0, 16).replace('T', ' ')} UTC · Annual rate 4% · Dividend
        yield 0.4% · Illustrative IVs and premiums, not quotes
      </p>
      {/* Phones scroll the table sideways instead of the page. */}
      <div className="overflow-x-auto">
        <table>
          <thead>
            <tr>
              {['Leg', 'Quantity', 'Strike', 'Expiration (UTC)', 'IV', 'Entry per unit'].map((t) => (
                <th key={t}>{t}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {s.strategy.position.legs.map((l, i) => (
              <tr key={i}>
                <td>{l.type === 'option' ? l.optionType : l.type}</td>
                <td>{l.quantity}</td>
                <td>{l.type === 'option' ? money(l.strike) : '—'}</td>
                <td>
                  {l.type === 'option' ? new Date(l.expirationTimestamp).toISOString().slice(0, 10) : '—'}
                </td>
                <td>{l.type === 'option' ? (100 * l.impliedVolatility!).toFixed(1) + '%' : '—'}</td>
                <td>{money(l.entryPrice)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <StrategyCard s={s} />
      <details>
        <summary>TypeScript for {s.strategy.name}</summary>
        <pre className="overflow-x-auto">
          <code>{code}</code>
        </pre>
      </details>
      <details onToggle={(e) => showExperiments(e.currentTarget.open)}>
        <summary>Time decay, smiles, stress envelopes and surfaces</summary>
        {experiments && <Experiments s={s} />}
      </details>
      <details onToggle={(e) => showEverything(e.currentTarget.open)}>
        <summary>All {data.strategies.length} strategies, three diagrams each</summary>
        {everything && <AllStrategies data={data} />}
      </details>
    </section>
  );
}
export function PnLExamples() {
  const [data, setData] = useState<Dataset>();
  const [implementation, setImplementation] = useState('React');
  useEffect(() => {
    let current = true;
    loadExampleData().then((loaded) => current && setData(loaded));
    return () => {
      current = false;
    };
  }, []);
  if (!data) return <p>Fetching the latest AAPL price…</p>;
  return (
    <div className={'prose max-w-none ' + controls}>
      <StrategyGallery data={data} />
      <h2>Interactive simulator</h2>
      <label>
        Implementation{' '}
        <select value={implementation} onChange={(e) => setImplementation(e.target.value)}>
          <option>React</option>
          <option>Vanilla TypeScript</option>
        </select>
      </label>
      {implementation === 'React' ? <Simulator data={data} /> : <Vanilla data={data} />}
    </div>
  );
}
