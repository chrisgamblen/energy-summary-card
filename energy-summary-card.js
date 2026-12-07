/* Energy Summary Card v1.0.1 - compact live energy summary, theme-agnostic, no dependencies. */
const VERSION = '1.0.1';
const W = 420, H = 212;           // design size; the card scales to its column width
const IDLE_KW = 0.05;             // below this a flow counts as idle
const MIN_SEGMENT_KW = 0.02;      // circuits below this are left out of the ring

const escapeHTML = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// Home Assistant's named theme colours (the same names Mushroom and tile cards accept).
const NAMED = new Set(['primary','accent','success','warning','error','info','red','pink','purple','deep-purple','indigo','blue','light-blue','cyan','teal','green','light-green','lime','yellow','amber','orange','deep-orange','brown','grey','blue-grey','black','white','disabled']);
function cssColour(value) {
  const v = String(value ?? '').trim();
  if (!v) return null;
  if (NAMED.has(v)) return `var(--${v}-color)`;
  if (/^--[\w-]+$/.test(v)) return `var(${v})`;
  if (/^[#\w(),.%\s/-]+$/.test(v) && !/[;{}<>]/.test(v)) return v;
  throw new Error(`"${v}" is not a colour.`);
}
const CIRCUIT_COLOURS = ['#4e79e6', '#f2b134', '#e377c2', '#59a14f', '#76b7b2', '#9c755f'];

function number(value) {
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
}
// Power in kW from a sensor in W, kW or MW.
function kw(stateObj) {
  const v = number(stateObj?.state);
  if (v === null) return null;
  const unit = String(stateObj.attributes?.unit_of_measurement ?? 'kW').trim();
  if (unit === 'W') return v / 1000;
  if (unit === 'MW') return v * 1000;
  return v;
}
const fmtKw = v => v === null ? '\u2014' : `${Math.abs(v) < IDLE_KW ? '0' : Math.abs(v).toFixed(1)} kW`;

function money(value, unit, locale) {
  const abs = Math.abs(value);
  if (/^[A-Z]{3}$/.test(unit ?? '')) {
    try { return new Intl.NumberFormat(locale || undefined, {style:'currency', currency:unit}).format(abs); } catch (e) { /* fall through */ }
  }
  return unit ? `${unit}${abs.toFixed(2)}` : abs.toFixed(2);
}
function rateText(stateObj) {
  const v = number(stateObj?.state);
  if (v === null) return null;
  const unit = String(stateObj.attributes?.unit_of_measurement ?? '');
  return unit.startsWith('p/') ? `${v.toFixed(1)}${unit}` : `${+v.toFixed(3)}${unit ? ' ' + unit : ''}`;
}

function statusText(m) {
  if (m.grid.exporting) return 'Exporting to grid';
  if (m.battery.charging && m.grid.importing && m.solar.idle) return 'Charging from grid';
  if (m.battery.charging && !m.solar.idle) return 'Charging from solar';
  if (m.battery.discharging) return 'Running on battery';
  if (!m.solar.idle) return 'Solar powering home';
  return 'Using grid';
}
function batteryTone(b) {
  if (b.charging) return 'var(--success-color, #43a047)';
  if (b.soc !== null && b.soc < 20) return 'var(--error-color, #db4437)';
  if (b.soc !== null && b.soc < 40) return 'var(--warning-color, #ffa600)';
  if (b.discharging) return 'var(--energy-battery-out-color, #4db6ac)';
  return 'var(--secondary-text-color)';
}
function batteryIcon(b) {
  const soc = b.soc === null ? null : Math.max(0, Math.min(100, b.soc));
  if (soc === null) return b.charging ? 'mdi:battery-charging' : 'mdi:battery-unknown';
  const step = Math.round(soc / 10) * 10;
  if (b.charging) return `mdi:battery-charging-${Math.max(step, 10)}`;
  if (step >= 100) return 'mdi:battery';
  if (step <= 0) return 'mdi:battery-outline';
  return `mdi:battery-${step}`;
}

// Circuits: a circuit's own share is its reading minus the circuits that say they are included in it,
// the same way the Energy dashboard's "upstream device" setting works.
function segments(config, states, homeKw) {
  const circuits = config.circuits ?? [];
  const reading = new Map(circuits.map(c => [c.entity, kw(states[c.entity])]));
  const out = circuits.map((c, i) => {
    const own = reading.get(c.entity);
    const children = circuits.filter(x => x.included_in === c.entity).reduce((sum, x) => sum + (reading.get(x.entity) ?? 0), 0);
    return {
      name: c.name ?? states[c.entity]?.attributes?.friendly_name ?? c.entity,
      kw: own === null ? null : Math.max(own - children, 0),
      color: c.color ? cssColour(c.color) : CIRCUIT_COLOURS[i % CIRCUIT_COLOURS.length],
    };
  });
  if (config.show_other && homeKw !== null && circuits.length) {
    const top = circuits.filter(c => !c.included_in).reduce((sum, c) => sum + (reading.get(c.entity) ?? 0), 0);
    out.push({name: 'Other', kw: Math.max(homeKw - top, 0), color: 'var(--secondary-text-color)', other: true});
  }
  return out.filter(s => s.kw !== null && s.kw >= MIN_SEGMENT_KW);
}

const MIX_COLOURS = {solar:'var(--energy-solar-color, #ff9800)', battery:'var(--energy-battery-out-color, #4db6ac)', grid:'var(--energy-grid-consumption-color, #488fc2)'};
// What is powering the house right now: solar first, then battery discharge, then grid (as the Energy dashboard attributes it).
function homeMix(m) {
  const home = Math.max(m.home.kw ?? 0, 0);
  const solar = Math.min(Math.max(m.solar.kw ?? 0, 0), home);
  const battery = m.battery.discharging ? Math.min(-m.battery.kw, home - solar) : 0;
  const grid = Math.max(home - solar - battery, 0);
  return [['solar', solar], ['battery', battery], ['grid', grid]]
    .filter(([, kw]) => kw >= IDLE_KW).map(([source, kw]) => ({source, kw, color: MIX_COLOURS[source]}));
}
// Spread N dots across sources in proportion, interleaved (smooth weighted round-robin).
function mixSlots(weights, n = 10) {
  const total = weights.reduce((a, b) => a + b, 0);
  if (!total) return [];
  const current = weights.map(() => 0), slots = [];
  for (let i = 0; i < n; i++) {
    weights.forEach((w, j) => { current[j] += w / total; });
    let best = 0;
    current.forEach((c, j) => { if (c > current[best]) best = j; });
    current[best] -= 1;
    slots.push(best);
  }
  return slots;
}

function model(config, states, locale) {
  const sign = (v, invert) => v === null ? null : (invert ? -v : v);
  const solarKw = config.solar ? kw(states[config.solar]) : null;
  const gridKw = sign(kw(states[config.grid]), config.invert_grid);
  const battKw = sign(kw(states[config.battery]), config.invert_battery);
  const soc = number(states[config.battery_soc]?.state);
  const homeKw = kw(states[config.home]);
  const m = {
    solar: {enabled: !!config.solar, kw: solarKw, idle: solarKw === null || solarKw < IDLE_KW},
    grid: {kw: gridKw, importing: gridKw !== null && gridKw >= IDLE_KW, exporting: gridKw !== null && gridKw <= -IDLE_KW},
    battery: {kw: battKw, soc, charging: battKw !== null && battKw >= IDLE_KW, discharging: battKw !== null && battKw <= -IDLE_KW},
    home: {kw: homeKw},
  };
  m.grid.idle = !m.grid.importing && !m.grid.exporting;
  m.battery.idle = !m.battery.charging && !m.battery.discharging;
  m.battery.tone = batteryTone(m.battery);
  m.battery.icon = batteryIcon(m.battery);
  m.status = statusText(m);

  const costObj = states[config.cost];
  const cost = number(costObj?.state);
  const earn = cost !== null && cost < 0;
  m.cost = {
    value: cost, earn,
    label: earn ? 'Earned today' : 'Spent today',
    text: cost === null ? '\u2014' : (earn ? '+' : '') + money(cost, costObj.attributes?.unit_of_measurement, locale),
  };
  const rate = config.rate ? rateText(states[config.rate]) : null;
  const exportRate = config.export_rate ? rateText(states[config.export_rate]) : null;
  m.sub = m.grid.exporting
    ? (exportRate ? `Exporting at ${exportRate}` : m.status)
    : (rate ? `${rate} \u00b7 ${m.status}` : m.status);
  m.segments = segments(config, states, homeKw);
  m.homeMix = homeMix(m);
  return m;
}

const STYLE = `
:host{display:block}
ha-card{overflow:hidden;cursor:pointer;height:100%}
ha-card.no-tap{cursor:default}
.wrap{position:relative;height:calc(${H}px * var(--s,1))}
.stage{position:absolute;left:0;top:0;width:${W}px;height:${H}px;transform:scale(var(--s,1));transform-origin:0 0;color:var(--primary-text-color);font-family:inherit}
.sec{color:var(--secondary-text-color)}
.num{font-variant-numeric:tabular-nums}
svg.fl{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible}
.ln{stroke:var(--divider-color);stroke-width:2;fill:none}
.dots{fill:none;stroke-width:4;stroke-linecap:round;stroke-dasharray:0 14;opacity:0;transition:opacity .4s}
.dots.on{opacity:1;animation:flow var(--dur,2s) linear infinite}
.dots.rev{animation-direction:reverse}
@keyframes flow{to{stroke-dashoffset:-28}}
.mix{fill:none;stroke-width:4;stroke-linecap:round;animation:mix var(--dur,10s) linear infinite}
@keyframes mix{from{stroke-dashoffset:var(--o0)}to{stroke-dashoffset:var(--o1)}}
.money{position:absolute;left:18px;top:14px;max-width:230px}
.lab{font-size:13px}
.amt{font-size:46px;font-weight:300;line-height:1.05;white-space:nowrap;transition:color .4s}
.earn .amt{color:var(--success-color,#43a047)}
.sub{font-size:13px;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.home{position:absolute;left:356px;top:58px;transform:translate(-50%,-50%);width:80px;height:80px;border-radius:50%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px}
.home .segs{position:absolute;inset:0;width:100%;height:100%;transform:rotate(-90deg)}
.home .segs circle{fill:none;stroke-width:6;transition:stroke-dasharray .8s,stroke-dashoffset .8s}
.home ha-icon{--mdc-icon-size:22px}
.home span{font-size:13px;font-weight:500}
.legend{position:absolute;right:112px;top:24px;display:grid;grid-template-columns:auto auto;gap:1px 6px;font-size:12px;line-height:1.35;text-align:right;align-items:center}
.legend i{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:5px;vertical-align:1px}
.legend b{font-weight:500}
.nd{position:absolute;transform:translate(-50%,-50%);width:32px;height:32px;border-radius:50%;display:grid;place-items:center;box-shadow:inset 0 0 0 2px var(--c);color:var(--c);transition:box-shadow .4s,color .4s}
.nd ha-icon{--mdc-icon-size:18px;display:flex}
.nd.idle{box-shadow:inset 0 0 0 2px var(--divider-color);color:var(--secondary-text-color)}
.nv{position:absolute;font-size:14px;font-weight:500;line-height:1.15;white-space:nowrap}
.nv small{display:block;font-size:12px;font-weight:400;color:var(--secondary-text-color)}
.hub{position:absolute;left:210px;top:160px;transform:translate(-50%,-50%);width:56px;height:56px;display:grid;place-items:center;color:var(--bc)}
.hub .soc{position:absolute;inset:0;width:100%;height:100%;transform:rotate(-90deg)}
.hub .trk{stroke:var(--divider-color, rgba(127,127,127,.25))}
.hub .arc{stroke:var(--bc);stroke-linecap:round;transition:stroke-dashoffset .8s,stroke .4s}
.hub.charging .arc{animation:pulse 1.8s ease-in-out infinite}
.hub ha-icon{--mdc-icon-size:24px;display:flex}
@keyframes pulse{50%{opacity:.55}}
.hidden{display:none!important}
@media (prefers-reduced-motion:reduce){.mix,.dots.on,.hub.charging .arc{animation:none}}
`;

const SOLAR = 'M104 160 H180', GRID = 'M316 160 H240', HOME = 'M230 142 C268 112 356 136 356 100';
const RING_R = 36, RING_C = 2 * Math.PI * RING_R, SOC_R = 25, SOC_C = 2 * Math.PI * SOC_R;

const TEMPLATE = `
<ha-card><div class="wrap"><div class="stage">
  <svg class="fl" viewBox="0 0 ${W} ${H}" aria-hidden="true">
    <path class="ln" data-k="solarLn" d="${SOLAR}"/><path class="ln" d="${GRID}"/><path class="ln" d="${HOME}"/>
    <path class="dots" data-k="solarDots" d="${SOLAR}" style="stroke:var(--energy-solar-color,#ff9800)"/>
    <path class="dots" data-k="gridDots" d="${GRID}"/>
    <g data-k="homeDots"></g>
  </svg>
  <div class="money" data-k="money"><div class="lab sec" data-k="lab"></div><div class="amt num" data-k="amt"></div><div class="sub sec num" data-k="sub"></div></div>
  <div class="legend num" data-k="legend"></div>
  <div class="home"><svg class="segs" viewBox="0 0 80 80" data-k="segs"></svg><ha-icon icon="mdi:home-outline"></ha-icon><span class="num" data-k="homeV"></span></div>
  <div class="nd" data-k="solarIc" style="left:86px;top:160px;--c:var(--energy-solar-color,#ff9800)"><ha-icon icon="mdi:solar-power-variant"></ha-icon></div>
  <div class="nv num" data-k="solarNv" style="right:356px;top:143px;text-align:right"><span data-k="solarV"></span><small>Solar</small></div>
  <div class="hub" data-k="hub"><svg class="soc" viewBox="0 0 56 56"><circle class="trk" cx="28" cy="28" r="${SOC_R}" fill="none" stroke-width="4"/><circle class="arc" data-k="arc" cx="28" cy="28" r="${SOC_R}" fill="none" stroke-width="4" stroke-dasharray="${SOC_C.toFixed(1)}" stroke-dashoffset="${SOC_C.toFixed(1)}"/></svg><ha-icon data-k="battIc"></ha-icon></div>
  <div class="nv num" style="left:210px;top:190px;transform:translateX(-50%);font-size:13px"><span data-k="soc"></span> <span class="sec" style="font-weight:400" data-k="bst"></span></div>
  <div class="nd" data-k="gridIc" style="left:334px;top:160px"><ha-icon icon="mdi:transmission-tower"></ha-icon></div>
  <div class="nv num" style="left:356px;top:143px"><span data-k="gridV"></span><small data-k="gridL">Grid</small></div>
</div></div></ha-card>`;

const flowDuration = v => `${Math.max(0.6, Math.min(4, 3 / Math.max(Math.abs(v ?? 0), 0.3))).toFixed(2)}s`;

const FORM_LABELS = {cost:'Net cost today', rate:'Import rate (optional)', export_rate:'Export rate (optional)', solar:'Solar power (optional)', grid:'Grid power (positive = importing)', battery:'Battery power (positive = charging)', battery_soc:'Battery state of charge', home:'Home power', invert_grid:'Invert grid sign', invert_battery:'Invert battery sign', circuits:'Circuits for the home ring', show_values:'Show circuit values', show_other:'Show "Other" segment', tap_action:'Tap action'};
const ENTITY_KEYS = ['cost','grid','battery','battery_soc','home'];

class EnergySummaryCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({mode:'open'});
    this.addEventListener('click', () => {
      const action = this._config?.tap_action;
      if (action?.action && action.action !== 'none')
        this.dispatchEvent(new CustomEvent('hass-action', {detail:{config:{entity:this._config.home, tap_action:action}, action:'tap'}, bubbles:true, composed:true}));
    });
  }
  connectedCallback() {
    if (typeof ResizeObserver === 'function' && !this._ro) {
      this._ro = new ResizeObserver(() => this._scale());
    }
    const wrap = this._el?.wrap;
    if (this._ro && wrap) this._ro.observe(wrap);
  }
  disconnectedCallback() { this._ro?.disconnect(); }

  setConfig(config) {
    for (const key of ENTITY_KEYS)
      if (!config[key] || !String(config[key]).startsWith('sensor.')) throw new Error(`${key}: choose a sensor entity.`);
    for (const key of ['solar','rate','export_rate'])
      if (config[key] !== undefined && config[key] !== null && config[key] !== '' && !String(config[key]).startsWith('sensor.')) throw new Error(`${key}: choose a sensor entity.`);
    if (config.circuits !== undefined && !Array.isArray(config.circuits)) throw new Error('circuits must be a list of {entity, name, included_in, color}.');
    const circuits = (config.circuits ?? []).map((c, i) => {
      if (typeof c === 'string') c = {entity: c};
      if (!c?.entity || !String(c.entity).startsWith('sensor.')) throw new Error(`circuits[${i}]: choose a sensor entity.`);
      if (c.color) cssColour(c.color);
      return c;
    });
    const ids = new Set(circuits.map(c => c.entity));
    for (const c of circuits)
      if (c.included_in && !ids.has(c.included_in)) throw new Error(`circuits: ${c.entity} is included_in ${c.included_in}, which is not in the list.`);
    if (config.tap_action !== undefined && (typeof config.tap_action !== 'object' || config.tap_action === null)) throw new Error('tap_action must be an action object, for example {action: navigate, navigation_path: /energy}.');
    this._config = {show_values:false, show_other:false, invert_grid:false, invert_battery:false, ...config, solar: config.solar || null, circuits};
    this._watched = [...ENTITY_KEYS, 'solar', 'rate', 'export_rate'].map(k => this._config[k]).filter(Boolean).concat(circuits.map(c => c.entity));
    this._build();
    if (this._hass) this._update();
  }

  set hass(hass) {
    const changed = !this._hass || this._watched?.some(id => hass.states[id] !== this._hass.states[id]);
    this._hass = hass;
    if (changed) this._update();
  }

  _build() {
    const root = this.shadowRoot;
    root.innerHTML = `<style>${STYLE}</style>${TEMPLATE}`;
    if (typeof root.querySelector !== 'function') { this._el = null; return; }
    this._el = {wrap: root.querySelector('.wrap'), card: root.querySelector('ha-card')};
    root.querySelectorAll('[data-k]').forEach(n => { this._el[n.dataset.k] = n; });
    this._el.card.classList.toggle('no-tap', !this._config.tap_action || this._config.tap_action.action === 'none');
    const showSolar = !!this._config.solar;
    for (const k of ['solarLn','solarDots','solarIc','solarNv']) this._el[k].classList.toggle('hidden', !showSolar);
    if (this._ro) { this._ro.disconnect(); this._ro.observe(this._el.wrap); }
    this._scale();
  }

  _scale() {
    const wrap = this._el?.wrap;
    if (!wrap || !wrap.clientWidth) return;
    wrap.style.setProperty('--s', (wrap.clientWidth / W).toFixed(4));
  }

  _update() {
    if (!this._config || !this._hass || !this._el) return;
    const e = this._el;
    const m = EnergySummaryCard.model(this._config, this._hass.states, this._hass.locale?.language ?? this._hass.language);

    e.money.classList.toggle('earn', m.cost.earn);
    e.lab.textContent = m.cost.label;
    e.amt.textContent = m.cost.text;
    e.sub.textContent = m.sub;

    e.solarV.textContent = fmtKw(m.solar.kw);
    e.solarIc.classList.toggle('idle', m.solar.idle);
    const gridColour = m.grid.exporting ? 'var(--energy-grid-return-color, #8353d1)' : 'var(--energy-grid-consumption-color, #488fc2)';
    e.gridV.textContent = fmtKw(m.grid.kw);
    e.gridL.textContent = m.grid.exporting ? 'Grid out' : m.grid.importing ? 'Grid in' : 'Grid';
    e.gridIc.style.setProperty('--c', gridColour);
    e.gridIc.classList.toggle('idle', m.grid.idle);

    e.hub.style.setProperty('--bc', m.battery.tone);
    e.hub.classList.toggle('charging', m.battery.charging);
    e.arc.setAttribute('stroke-dashoffset', (SOC_C * (1 - Math.max(0, Math.min(100, m.battery.soc ?? 0)) / 100)).toFixed(1));
    e.battIc.setAttribute('icon', m.battery.icon);
    e.soc.textContent = m.battery.soc === null ? '\u2014' : `${Math.round(m.battery.soc)}%`;
    e.bst.textContent = m.battery.kw === null ? '' : m.battery.idle ? '\u00b7 idle' : `\u00b7 ${m.battery.charging ? '+' : '\u2212'}${fmtKw(m.battery.kw)}`;

    e.homeV.textContent = fmtKw(m.home.kw);
    const segs = m.segments;
    const total = segs.reduce((sum, s) => sum + s.kw, 0);
    const gap = segs.length > 1 ? 3 : 0;
    let offset = 0;
    e.segs.innerHTML = total > 0
      ? segs.map(s => {
          const len = RING_C * s.kw / total;
          const html = `<circle cx="40" cy="40" r="${RING_R}" style="stroke:${s.color}" stroke-dasharray="${Math.max(len - gap, 0.5).toFixed(2)} ${RING_C.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}"/>`;
          offset += len;
          return html;
        }).join('')
      : `<circle cx="40" cy="40" r="${RING_R}" style="stroke:var(--primary-text-color);opacity:.8"/>`;
    e.legend.innerHTML = segs.map(s => `<span class="sec"><i style="background:${s.color}"></i>${escapeHTML(s.name)}</span><b>${this._config.show_values ? s.kw.toFixed(2) : ''}</b>`).join('');

    const flow = (el, value, active, reverse, colour) => {
      el.classList.toggle('on', active);
      el.classList.toggle('rev', !!reverse);
      el.style.setProperty('--dur', flowDuration(value));
      if (colour) el.style.stroke = colour;
    };
    flow(e.solarDots, m.solar.kw, m.solar.enabled && !m.solar.idle);
    flow(e.gridDots, m.grid.kw, !m.grid.idle, m.grid.exporting, gridColour);
    const SLOTS = 10, STEP = 14, PERIOD = SLOTS * STEP;
    const slots = mixSlots(m.homeMix.map(x => x.kw), SLOTS);
    const dur = (parseFloat(flowDuration(m.home.kw)) * SLOTS / 2).toFixed(2);
    const mixKey = slots.join('') + m.homeMix.map(x => x.source).join();
    if (mixKey === this._mixKey) {
      e.homeDots.querySelectorAll('path').forEach(path => path.style.setProperty('--dur', `${dur}s`));
      return;
    }
    this._mixKey = mixKey;
    e.homeDots.innerHTML = m.homeMix.map((x, j) => {
      const at = slots.map((s, i) => s === j ? i : -1).filter(i => i >= 0);
      if (!at.length) return '';
      const dash = at.map((p, k) => `0 ${(((k + 1 < at.length ? at[k + 1] : at[0] + SLOTS) - p) * STEP)}`).join(' ');
      const o0 = -at[0] * STEP;
      return `<path class="mix" d="${HOME}" style="stroke:${x.color};stroke-dasharray:${dash};--o0:${o0};--o1:${o0 - PERIOD};--dur:${dur}s"/>`;
    }).join('');
  }

  static getConfigForm() {
    const sensor = name => ({name, selector:{entity:{domain:'sensor'}}});
    return {
      schema:[
        {...sensor('cost'), required:true},
        {name:'', type:'grid', schema:[sensor('rate'), sensor('export_rate')]},
        sensor('solar'),
        {...sensor('grid'), required:true},
        {name:'', type:'grid', schema:[{...sensor('battery'), required:true}, {...sensor('battery_soc'), required:true}]},
        {...sensor('home'), required:true},
        {name:'circuits', selector:{object:{multiple:true, label_field:'name', fields:{
          entity:{label:'Power sensor', required:true, selector:{entity:{domain:'sensor'}}},
          name:{label:'Name', selector:{text:{}}},
          included_in:{label:'Included in (upstream circuit)', selector:{entity:{domain:'sensor'}}},
          color:{label:'Colour', selector:{text:{}}},
        }}}},
        {name:'', type:'grid', schema:['show_values','show_other','invert_grid','invert_battery'].map(name => ({name, selector:{boolean:{}}}))},
        {name:'tap_action', selector:{ui_action:{}}},
      ],
      computeLabel: schema => FORM_LABELS[schema.name],
    };
  }
  static getStubConfig(hass) {
    const ids = Object.keys(hass?.states ?? {});
    const find = (...patterns) => ids.find(id => id.startsWith('sensor.') && !/invert/.test(id) && patterns.every(p => p.test(id)));
    return {
      cost: find(/cost/, /today/) ?? 'sensor.electricity_cost_today',
      solar: find(/(pv|solar)/, /power/) ?? 'sensor.solar_power',
      grid: find(/grid/, /power/) ?? 'sensor.grid_power',
      battery: find(/battery/, /power/) ?? 'sensor.battery_power',
      battery_soc: find(/battery/, /(soc|state_of_charge)/) ?? 'sensor.battery_state_of_charge',
      home: find(/(consumed|load|consumption)/, /power/) ?? find(/home/, /power/) ?? 'sensor.home_power',
    };
  }
  getCardSize() { return 4; }
  getGridOptions() { return {columns:12, min_columns:6, rows:'auto'}; }
}
EnergySummaryCard.model = model;
EnergySummaryCard.mixSlots = mixSlots;

if (!customElements.get('energy-summary-card')) {
  customElements.define('energy-summary-card', EnergySummaryCard);
  window.customCards = window.customCards || [];
  window.customCards.push({type:'energy-summary-card', name:'Energy Summary Card', description:"Today's cost, live solar, grid and battery flow, and home use split by circuit.", preview:false, documentationURL:'https://github.com/chrisgamblen/energy-summary-card'});
  console.info(`%c ENERGY-SUMMARY-CARD %c v${VERSION} `, 'background:#43a047;color:#fff;font-weight:700', 'background:#333;color:#fff');
}
