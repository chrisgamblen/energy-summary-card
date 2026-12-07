const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const registry = new Map();
const context = vm.createContext({
  HTMLElement: class {
    constructor() { this.dispatched = []; this.listeners = []; }
    attachShadow() { this.shadowRoot = { innerHTML: '' }; return this.shadowRoot; }
    addEventListener(type, fn) { this.listeners.push([type, fn]); }
    dispatchEvent(event) { this.dispatched.push(event); }
  },
  CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
  Intl, Math, Number, String, Map, Set, Array, Object, Error, console: { info() {} },
  window: {},
  customElements: { get: key => registry.get(key), define: (key, value) => registry.set(key, value) },
});
vm.runInContext(fs.readFileSync(path.join(__dirname, '../energy-summary-card.js'), 'utf8'), context);
const Card = registry.get('energy-summary-card');

const base = {
  cost: 'sensor.cost', rate: 'sensor.rate', export_rate: 'sensor.export_rate',
  solar: 'sensor.pv', grid: 'sensor.grid', battery: 'sensor.batt', battery_soc: 'sensor.soc', home: 'sensor.home',
  circuits: [
    { entity: 'sensor.cu_house', name: 'House' },
    { entity: 'sensor.cu_kitchen', name: 'Kitchen' },
    { entity: 'sensor.cu_cabin', name: 'Cabin', included_in: 'sensor.cu_kitchen' },
  ],
};
const st = (state, unit = 'kW') => ({ state: String(state), attributes: { unit_of_measurement: unit } });
function states(over = {}) {
  return {
    'sensor.cost': st(5.9067, 'GBP'), 'sensor.rate': st(14.1309, 'p/kWh'), 'sensor.export_rate': st(16.43, 'p/kWh'),
    'sensor.pv': st(0), 'sensor.grid': st(10.64), 'sensor.batt': st(8.79), 'sensor.soc': st(88.2, '%'), 'sensor.home': st(1.24),
    'sensor.cu_house': st(518.84, 'W'), 'sensor.cu_kitchen': st(637.62, 'W'), 'sensor.cu_cabin': st(295.98, 'W'),
    ...over,
  };
}
const model = (over = {}, config = {}) => Card.model({ ...base, ...config }, states(over), 'en-GB');

test('spent today with rate and plain-words status', () => {
  const m = model();
  assert.equal(m.cost.label, 'Spent today');
  assert.equal(m.cost.text, '£5.91');
  assert.equal(m.cost.earn, false);
  assert.equal(m.sub, '14.1p/kWh · Charging from grid');
  assert.equal(m.battery.charging, true);
  assert.equal(m.battery.icon, 'mdi:battery-charging-90');
});
test('negative cost reads as earned, and exporting shows the export rate', () => {
  const m = model({ 'sensor.cost': st(-2.37, 'GBP'), 'sensor.pv': st(5.8), 'sensor.grid': st(-3.1), 'sensor.batt': st(1.2) });
  assert.equal(m.cost.label, 'Earned today');
  assert.equal(m.cost.text, '+£2.37');
  assert.equal(m.grid.exporting, true);
  assert.equal(m.sub, 'Exporting at 16.4p/kWh');
});
test('battery colour: green charging, teal discharging, grey idle, amber and red when low', () => {
  assert.match(model().battery.tone, /success-color/);
  assert.match(model({ 'sensor.batt': st(-1.9), 'sensor.soc': st(60, '%') }).battery.tone, /battery-out-color/);
  assert.match(model({ 'sensor.batt': st(0.001), 'sensor.soc': st(60, '%') }).battery.tone, /secondary-text-color/);
  assert.match(model({ 'sensor.batt': st(-1.9), 'sensor.soc': st(35, '%') }).battery.tone, /warning-color/);
  assert.match(model({ 'sensor.batt': st(-1.9), 'sensor.soc': st(12, '%') }).battery.tone, /error-color/);
  assert.match(model({ 'sensor.batt': st(2), 'sensor.soc': st(12, '%') }).battery.tone, /success-color/);
  assert.equal(model({ 'sensor.batt': st(-1.9), 'sensor.soc': st(46, '%') }).status, 'Running on battery');
});
test('included_in circuits are subtracted from their upstream circuit, like the Energy dashboard', () => {
  const segs = model().segments;
  assert.deepEqual(segs.map(s => s.name), ['House', 'Kitchen', 'Cabin']);
  assert.ok(Math.abs(segs[1].kw - (0.63762 - 0.29598)) < 1e-9);
  assert.ok(Math.abs(segs[2].kw - 0.29598) < 1e-9);
});
test('Other is hidden by default and shows the unmeasured remainder when enabled', () => {
  assert.equal(model().segments.some(s => s.other), false);
  const other = model({}, { show_other: true }).segments.find(s => s.other);
  assert.ok(Math.abs(other.kw - (1.24 - 0.51884 - 0.63762)) < 1e-9);
});
test('invert options flip sign conventions', () => {
  const m = model({ 'sensor.grid': st(-10.64), 'sensor.batt': st(-8.79) }, { invert_grid: true, invert_battery: true });
  assert.equal(m.grid.importing, true);
  assert.equal(m.battery.charging, true);
});
test('unavailable sensors render as dashes, not errors', () => {
  const m = model({ 'sensor.cost': { state: 'unavailable', attributes: {} }, 'sensor.soc': { state: 'unknown', attributes: {} } });
  assert.equal(m.cost.text, '—');
  assert.equal(m.battery.soc, null);
});
test('setConfig validates entities and circuits', () => {
  const card = new Card();
  assert.throws(() => card.setConfig({ ...base, grid: undefined }), /grid/);
  assert.throws(() => card.setConfig({ ...base, circuits: [{ entity: 'sensor.a', included_in: 'sensor.b' }] }), /included_in/);
  assert.throws(() => card.setConfig({ ...base, circuits: [{ entity: 'sensor.a', color: 'red;x' }] }), /colour/);
  card.setConfig(base);
  assert.match(card.shadowRoot.innerHTML, /ha-card/);
});
test('tap action dispatches hass-action', () => {
  const card = new Card();
  card.setConfig({ ...base, tap_action: { action: 'navigate', navigation_path: '/energy' } });
  card.listeners.find(([t]) => t === 'click')[1]();
  assert.equal(card.dispatched[0].type, 'hass-action');
  assert.equal(card.dispatched[0].detail.config.tap_action.navigation_path, '/energy');
});
test('home mix: solar first, then battery, then grid', () => {
  const mix = model({ 'sensor.pv': st(0.6), 'sensor.batt': st(-0.8), 'sensor.grid': st(0.5), 'sensor.home': st(1.9) }).homeMix;
  assert.deepEqual(Array.from(mix, x => x.source), ['solar', 'battery', 'grid']);
  assert.ok(Math.abs(mix[2].kw - 0.5) < 1e-9);
  assert.deepEqual(Array.from(model().homeMix, x => x.source), ['grid']);
  const sunny = model({ 'sensor.pv': st(5.8), 'sensor.grid': st(-3.1), 'sensor.batt': st(1.2), 'sensor.home': st(1.5) }).homeMix;
  assert.deepEqual(Array.from(sunny, x => x.source), ['solar']);
});
test('mix dots are shared out in proportion and interleaved', () => {
  const slots = Array.from(Card.mixSlots([6, 3, 1], 10));
  assert.equal(slots.filter(s => s === 0).length, 6);
  assert.equal(slots.filter(s => s === 1).length, 3);
  assert.equal(slots.filter(s => s === 2).length, 1);
  assert.notDeepEqual(slots.slice(0, 3), [0, 0, 0]);
  assert.equal(Card.mixSlots([], 10).length, 0);
});
