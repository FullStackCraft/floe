import { chart, viewBoxX } from './chart';
import type { Mark, Series } from './chart';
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

const ns = 'http://www.w3.org/2000/svg';
/** SVG elements for chart marks. camelCase attributes become kebab-case. */
function draw(marks: Mark[]) {
  return marks.map(({ tag, attrs, text }) => {
    const node = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attrs))
      node.setAttribute(
        key.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()),
        String(value)
      );
    if (text) node.textContent = text;
    return node;
  });
}

/**
 * Mount the vanilla TypeScript simulator. `data` comes from `loadExampleData()`. Returns a function
 * that stops resizing the chart, for when the simulator is removed.
 */
export function mountSimulator(root: HTMLElement, data: Dataset) {
  let c: Controls = { ...baseline },
    s = selectStrategy(data, c.strategy);
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '') => {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  };
  root.replaceChildren();
  function select(
    label: string,
    entries: readonly (readonly [string, string])[],
    change: (v: string) => void
  ) {
    const wrap = el('label', label + ' '),
      input = el('select');
    for (const [value, name] of entries) input.add(new Option(name, value));
    input.addEventListener('change', () => {
      change(input.value);
      render();
    });
    wrap.append(input);
    root.append(wrap, ' ');
    return input;
  }
  const strategy = select(
    'Strategy',
    data.strategies.map((s) => [s.position.id, s.name]),
    (id) => {
      c = { ...baseline, strategy: id };
      s = selectStrategy(data, id);
    }
  );
  const model = select(
    'Volatility model',
    models.map((m) => [m, m]),
    (m) => {
      c.model = m as Controls['model'];
    }
  );
  const controls = sliders(s.days, c).map((v) => {
    const row = el('div'),
      label = el('label', v.name + ' '),
      input = el('input'),
      output = el('output');
    input.type = 'range';
    input.min = String(v.min);
    input.step = String(v.step);
    input.addEventListener('input', () => {
      c[v.key] = Number(input.value);
      render();
    });
    label.append(input, ' ', output);
    row.append(label);
    root.append(row);
    return { input, output };
  });
  const reset = el('button', 'Reset assumptions'),
    readout = el('p'),
    figure = el('figure'),
    legend = el('figcaption'),
    stats = el('div');
  reset.addEventListener('click', () => {
    c = { ...baseline, strategy: c.strategy };
    render();
  });

  // The chart draws its marks in one layer and the hover line and label window in another.
  const svg = document.createElementNS(ns, 'svg'),
    plot = document.createElementNS(ns, 'g'),
    overlay = document.createElementNS(ns, 'g');
  svg.setAttribute('width', '100%');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Selected scenario and expiration P&L');
  svg.setAttribute('tabindex', '0');
  svg.style.touchAction = 'pan-y';
  svg.append(plot, overlay);
  let series: Series[] = [],
    view: ReturnType<typeof chart>,
    active: number | null = null;
  const show = (index: number | null) => {
    active = index;
    overlay.replaceChildren(...(index === null ? [] : draw(view.hover(index))));
  };
  const track = (e: PointerEvent) => show(view.nearest(viewBoxX(svg, e.clientX)));
  svg.addEventListener('pointermove', track);
  svg.addEventListener('pointerdown', track);
  // A lifted finger also "leaves", so touch keeps the label until focus moves elsewhere.
  svg.addEventListener('pointerleave', (e) => e.pointerType !== 'touch' && show(null));
  // Keep the focus ring for keyboard users. A click or tap shouldn't outline the chart.
  svg.addEventListener('focus', () => {
    svg.style.outline = svg.matches(':focus-visible') ? '' : 'none';
  });
  svg.addEventListener('blur', () => show(null));
  svg.addEventListener('keydown', (e) => {
    const next = view.key(active, e.key);
    if (next === undefined) return;
    e.preventDefault();
    show(next);
  });
  figure.append(svg, legend);
  root.append(reset, readout, figure, stats);

  // Lay the chart out at the figure's width, so its text keeps its size on phones.
  function paint() {
    view = chart(series, { reference: data.market.spot, width: figure.getBoundingClientRect().width });
    svg.setAttribute('viewBox', `0 0 ${view.width} ${view.height}`);
    plot.replaceChildren(...draw(view.marks));
    show(active);
  }
  const resize = new ResizeObserver(() => paint());
  resize.observe(figure);

  function render() {
    strategy.value = c.strategy;
    model.value = c.model;
    sliders(s.days, c).forEach((v, i) => {
      const { input, output } = controls[i];
      input.max = String(v.max);
      input.disabled = v.disabled;
      input.value = String(c[v.key]);
      output.value = input.value;
    });
    readout.textContent =
      `${describeQuote(data.quote)} · ${s.days - c.days} days remaining · ` +
      `IV shift ${(c.shift * 100).toFixed(0)} points`;
    const curve = selectedCurve(s, c);
    series = [toSeries('Selected scenario', curve), toSeries(referenceLabel(s), s.reference)];
    paint();
    legend.replaceChildren(
      ...view.legend.map(({ label, colors }) => {
        const item = el('span');
        item.style.marginRight = '1em';
        item.style.whiteSpace = 'nowrap';
        for (const color of colors) {
          const swatch = el('span', '━');
          swatch.style.color = color;
          item.append(swatch);
        }
        item.append(' ' + label);
        return item;
      })
    );
    stats.replaceChildren(
      ...summary(curve).map(({ label, value, color }) => {
        const row = el('div');
        if (color) {
          const dot = el('span', '● ');
          dot.style.color = color;
          row.append(dot);
        }
        row.append(label + ': ' + value);
        return row;
      })
    );
  }
  render();
  return () => resize.disconnect();
}
