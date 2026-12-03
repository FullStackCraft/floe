'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  annualizedReturn,
  calculateMarginRequirement,
  calculatePositionMetrics,
  kellyFraction,
  probabilityOfFinishingAbove,
  probabilityOfFinishingBelow,
  probabilityOfFinishingBetween,
  rewardToRiskRatio,
} from '../examples/pnl/floe';
import { describeQuote, money } from '../examples/pnl/model';
import { loadExampleData } from '../examples/pnl/strategies';
import type { Dataset } from '../examples/pnl/strategies';

const pct = (v: number | null, digits = 1) => (v === null ? '—' : (v * 100).toFixed(digits) + '%');
const signedMoney = (v: number | null) =>
  v === null ? '—' : (v > 1e-9 ? '+' : '') + money(v);

export function MetricsExamples() {
  const [data, setData] = useState<Dataset>();
  const [account, setAccount] = useState<'margin' | 'cash'>('margin');
  const [driftPct, setDriftPct] = useState<number>(3.6);
  const [customVol, setCustomVol] = useState<boolean>(false);
  const [volPct, setVolPct] = useState<number>(25);
  const [broadBasedIndex, setBroadBasedIndex] = useState<boolean>(false);
  const [leverageFactor, setLeverageFactor] = useState<number>(1);
  const [exerciseStyle, setExerciseStyle] = useState<'american' | 'european'>('american');
  const [selectedId, setSelectedId] = useState<string>('IC');

  useEffect(() => {
    let active = true;
    loadExampleData().then((loaded) => {
      if (active) {
        setData(loaded);
        const rn = ((loaded.market.riskFreeRate - (loaded.market.dividendYield ?? 0)) * 100);
        setDriftPct(+rn.toFixed(1));
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const computed = useMemo(() => {
    if (!data) return null;
    const { market, strategies } = data;
    const drift = driftPct / 100;
    const volatilityOverride = customVol ? volPct / 100 : undefined;

    const lowerBand = Math.round(market.spot * 0.97);
    const upperBand = Math.round(market.spot * 1.03);
    const distParams = {
      spot: market.spot,
      volatility: volatilityOverride ?? 0.25,
      timeToExpiry: 7 / 365,
      riskFreeRate: market.riskFreeRate,
      dividendYield: market.dividendYield,
      drift,
    };
    const bandStats = {
      lowerBand,
      upperBand,
      below: probabilityOfFinishingBelow(lowerBand, distParams),
      between: probabilityOfFinishingBetween(lowerBand, upperBand, distParams),
      above: probabilityOfFinishingAbove(upperBand, distParams),
    };

    const rows = strategies.map(({ name, position }) => {
      const metrics = calculatePositionMetrics(position, market, {
        drift,
        ...(volatilityOverride !== undefined ? { volatility: volatilityOverride } : {}),
      });
      const margin = calculateMarginRequirement(position, market, {
        account,
        broadBasedIndex,
        leverageFactor,
        exerciseStyle,
      });

      const rr =
        metrics.maxProfit.kind === 'finite' && metrics.maxLoss.kind === 'finite' && metrics.maxLoss.amount > 0
          ? rewardToRiskRatio(metrics.maxProfit.amount, metrics.maxLoss.amount)
          : null;

      const kelly =
        metrics.probabilityOfProfit !== null &&
        metrics.averageProfit !== null &&
        metrics.averageLoss !== null &&
        metrics.averageProfit > 0 &&
        metrics.averageLoss > 0
          ? kellyFraction(metrics.probabilityOfProfit, metrics.averageProfit / metrics.averageLoss)
          : metrics.kellyFraction;

      const simpleRom =
        metrics.maxProfit.kind === 'finite' &&
        margin.permitted &&
        margin.netRequirement !== null &&
        margin.netRequirement > 0 &&
        metrics.daysToExpiration !== null &&
        metrics.daysToExpiration > 0
          ? annualizedReturn(metrics.maxProfit.amount / margin.netRequirement, metrics.daysToExpiration)
          : null;

      const compoundRom =
        metrics.maxProfit.kind === 'finite' &&
        margin.permitted &&
        margin.netRequirement !== null &&
        margin.netRequirement > 0 &&
        metrics.daysToExpiration !== null &&
        metrics.daysToExpiration > 0
          ? (() => {
              try {
                return annualizedReturn(metrics.maxProfit.amount / margin.netRequirement, metrics.daysToExpiration, {
                  compounding: 'compound',
                });
              } catch {
                return null;
              }
            })()
          : null;

      return { id: position.id, name, position, metrics, margin, rr, kelly, simpleRom, compoundRom };
    });

    return { bandStats, rows };
  }, [data, account, driftPct, customVol, volPct, broadBasedIndex, leverageFactor, exerciseStyle]);

  if (!data || !computed) {
    return <p className="mt-8 text-gray-500">Fetching the latest AAPL price…</p>;
  }

  const riskNeutralPct = +((data.market.riskFreeRate - (data.market.dividendYield ?? 0)) * 100).toFixed(1);
  const focused = computed.rows.find((r) => r.id === selectedId) ?? computed.rows[0];

  return (
    <section className="not-prose mt-10 border-t border-gray-200 pt-8 space-y-6">
      <div>
        <h2 className="font-mono text-2xl font-bold text-gray-900">
          Interactive AAPL Trade Metrics &amp; Margin Screener
        </h2>
        <p className="mt-1 text-sm text-gray-600">
          {describeQuote(data.quote)} · Adjust drift, horizon volatility, and account margin parameters to see how
          POP, EV, Kelly sizing, and Cboe / Reg T capital requirements respond across all 18 strategies.
        </p>
      </div>

      {/* Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm">
        <label className="flex flex-col gap-1">
          <span className="font-medium text-gray-700">Account type</span>
          <select
            value={account}
            onChange={(e) => setAccount(e.target.value as 'margin' | 'cash')}
            className="rounded border border-gray-300 bg-white px-2.5 py-1.5"
          >
            <option value="margin">Margin account (Reg T / Cboe 10.3)</option>
            <option value="cash">Cash account</option>
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="font-medium text-gray-700 flex items-center justify-between">
            <span>Annual drift: {driftPct.toFixed(1)}%</span>
            {driftPct !== riskNeutralPct && (
              <button
                type="button"
                onClick={() => setDriftPct(riskNeutralPct)}
                className="text-xs text-[#CB3837] hover:underline"
              >
                Reset ({riskNeutralPct}%)
              </button>
            )}
          </span>
          <input
            type="range"
            min={-25}
            max={35}
            step={0.5}
            value={driftPct}
            onChange={(e) => setDriftPct(Number(e.target.value))}
          />
        </label>

        <div className="flex flex-col gap-1">
          <label className="font-medium text-gray-700 flex items-center gap-2">
            <input
              type="checkbox"
              checked={customVol}
              onChange={(e) => setCustomVol(e.target.checked)}
            />
            <span>Override horizon vol ({customVol ? `${volPct}%` : 'leg IV'})</span>
          </label>
          <input
            type="range"
            min={10}
            max={80}
            step={1}
            disabled={!customVol}
            value={volPct}
            onChange={(e) => setVolPct(Number(e.target.value))}
          />
        </div>

        <label className="flex flex-col gap-1">
          <span className="font-medium text-gray-700">Leverage factor (ETF / ETN)</span>
          <select
            value={leverageFactor}
            onChange={(e) => setLeverageFactor(Number(e.target.value))}
            className="rounded border border-gray-300 bg-white px-2.5 py-1.5"
          >
            <option value={1}>1× (standard equity / index)</option>
            <option value={1.5}>1.5× leveraged</option>
            <option value={2}>2× leveraged</option>
            <option value={3}>3× leveraged</option>
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="font-medium text-gray-700">Exercise style</span>
          <select
            value={exerciseStyle}
            onChange={(e) => setExerciseStyle(e.target.value as 'american' | 'european')}
            className="rounded border border-gray-300 bg-white px-2.5 py-1.5"
          >
            <option value="american">American (equity / ETF)</option>
            <option value="european">European (cash-settled index)</option>
          </select>
        </label>

        <label className="flex items-center gap-2 self-end pb-1.5 font-medium text-gray-700">
          <input
            type="checkbox"
            checked={broadBasedIndex}
            onChange={(e) => setBroadBasedIndex(e.target.checked)}
          />
          <span>Broad-based index (15% uncovered base)</span>
        </label>
      </div>

      {/* 7-day Lognormal Band Card */}
      <div className="rounded-lg border border-gray-200 bg-white p-4">
        <div className="text-xs font-mono uppercase tracking-wide text-gray-500 mb-2">
          7-Day Lognormal Price Probabilities (±3% around {money(data.market.spot)})
        </div>
        <div className="grid grid-cols-3 gap-4 text-sm">
          <div>
            <div className="text-gray-500">Below {money(computed.bandStats.lowerBand)}</div>
            <div className="font-mono text-lg font-semibold text-gray-900">{pct(computed.bandStats.below)}</div>
          </div>
          <div>
            <div className="text-gray-500">
              Between {money(computed.bandStats.lowerBand)}–{money(computed.bandStats.upperBand)}
            </div>
            <div className="font-mono text-lg font-semibold text-gray-900">{pct(computed.bandStats.between)}</div>
          </div>
          <div>
            <div className="text-gray-500">Above {money(computed.bandStats.upperBand)}</div>
            <div className="font-mono text-lg font-semibold text-gray-900">{pct(computed.bandStats.above)}</div>
          </div>
        </div>
      </div>

      {/* 18-Strategy Screener Table */}
      <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
        <table className="min-w-full text-xs">
          <thead className="bg-gray-50 text-left font-medium text-gray-600 border-b border-gray-200">
            <tr>
              <th className="px-3 py-2.5">Strategy</th>
              <th className="px-3 py-2.5 text-right">DTE</th>
              <th className="px-3 py-2.5 text-right">POP</th>
              <th className="px-3 py-2.5 text-right">EV</th>
              <th className="px-3 py-2.5 text-right">Avg Win / Loss</th>
              <th className="px-3 py-2.5 text-right">Reward:Risk</th>
              <th className="px-3 py-2.5 text-right">Kelly</th>
              <th className="px-3 py-2.5 text-right">Net Margin</th>
              <th className="px-3 py-2.5 text-right">Max ROM (Ann.)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 font-mono">
            {computed.rows.map((r) => {
              const selected = r.id === focused.id;
              return (
                <tr
                  key={r.id}
                  onClick={() => setSelectedId(r.id)}
                  className={`cursor-pointer transition-colors ${
                    selected ? 'bg-red-50/60' : 'hover:bg-gray-50'
                  }`}
                >
                  <td className="px-3 py-2 font-sans">
                    <span className="font-mono font-semibold text-gray-900">{r.id}</span>{' '}
                    <span className="text-gray-600">{r.name}</span>
                  </td>
                  <td className="px-3 py-2 text-right text-gray-600">
                    {r.metrics.daysToExpiration?.toFixed(0) ?? '—'}d
                  </td>
                  <td className="px-3 py-2 text-right font-semibold text-gray-900">
                    {pct(r.metrics.probabilityOfProfit)}
                  </td>
                  <td
                    className={`px-3 py-2 text-right ${
                      (r.metrics.expectedValue ?? 0) >= 0 ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {signedMoney(r.metrics.expectedValue)}
                  </td>
                  <td className="px-3 py-2 text-right text-gray-700">
                    {r.metrics.averageProfit !== null && r.metrics.averageLoss !== null
                      ? `${money(r.metrics.averageProfit)} / ${money(r.metrics.averageLoss)}`
                      : '—'}
                  </td>
                  <td className="px-3 py-2 text-right text-gray-700">
                    {r.rr !== null ? `${r.rr.toFixed(2)}×` : '—'}
                  </td>
                  <td className="px-3 py-2 text-right text-gray-700">{pct(r.kelly)}</td>
                  <td className="px-3 py-2 text-right">
                    {r.margin.permitted ? (
                      <span className="font-semibold text-gray-900">{money(r.margin.netRequirement!)}</span>
                    ) : (
                      <span className="text-rose-600 font-sans">Not permitted</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right text-gray-700">
                    {r.simpleRom !== null ? pct(r.simpleRom, 0) : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Focused Strategy Margin & Metrics Breakdown */}
      <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm space-y-2">
        <div className="font-mono font-semibold text-gray-900">
          Selected: {focused.id} · {focused.name} ({focused.metrics.method} metrics)
        </div>
        {focused.margin.permitted ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono">
            <div className="rounded bg-white p-2.5 border border-gray-200">
              <div className="text-gray-500 font-sans">Initial requirement</div>
              <div className="text-sm font-semibold">{money(focused.margin.initialRequirement!)}</div>
            </div>
            <div className="rounded bg-white p-2.5 border border-gray-200">
              <div className="text-gray-500 font-sans">Short proceeds (applied)</div>
              <div className="text-sm font-semibold">
                {money(focused.margin.shortProceeds)} ({money(focused.margin.proceedsApplied)})
              </div>
            </div>
            <div className="rounded bg-white p-2.5 border border-gray-200">
              <div className="text-gray-500 font-sans">Net cash / margin call</div>
              <div className="text-sm font-semibold">{money(focused.margin.netRequirement!)}</div>
            </div>
            <div className="rounded bg-white p-2.5 border border-gray-200">
              <div className="text-gray-500 font-sans">Max ROM (simple / compound)</div>
              <div className="text-sm font-semibold">
                {pct(focused.simpleRom, 0)} / {pct(focused.compoundRom, 0)}
              </div>
            </div>
          </div>
        ) : (
          <p className="text-rose-700 text-xs">{focused.margin.reason}</p>
        )}
        {focused.margin.components.length > 0 && (
          <div className="text-xs text-gray-600">
            <span className="font-medium text-gray-800">Margin components: </span>
            {focused.margin.components
              .map((c) => `${c.rule} (legs [${c.legs.join(', ')}]): ${money(c.amount)}`)
              .join(' · ')}
          </div>
        )}
      </div>
    </section>
  );
}
