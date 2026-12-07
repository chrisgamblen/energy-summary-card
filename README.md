# Energy Summary Card

A compact Home Assistant card for a wall dashboard: today's electricity cost, live solar, grid and battery flow, and what the house is using, split by circuit. It follows your theme and scales to whatever column it sits in.

![Energy Summary Card](docs/preview.png)

## Features

- **Cost first.** Today's net cost is the headline. When it goes negative it reads "Earned today" in your theme's success colour.
- **Plain words.** The line under the cost shows the current import rate and what's happening: *Charging from grid*, *Charging from solar*, *Exporting to grid*, *Running on battery*, *Solar powering home* or *Using grid*. While exporting it shows the export rate instead.
- **Live flow.** Solar and grid feed the battery hub, and the hub feeds home, with animated dots that speed up as more power moves. Grid dots reverse while exporting; idle sources fade to grey.
- **Battery ring.** State of charge around the battery: green while charging, teal while discharging, grey when idle. Amber under 40% and red under 20% when it isn't charging, so red only ever means "running low".
- **Home ring by circuit.** Split the home ring by consumer unit or circuit. A circuit can be `included_in` another, and its power is taken out of the upstream one, the same way the Energy dashboard's *upstream device* setting works.
- Theme colours only: standard Home Assistant variables including the Energy dashboard's own `--energy-*-color` variables.
- Visual editor, tap action, respects reduced motion.
- One JavaScript file, no build step or dependencies.

## Install with HACS

1. In HACS, open **Custom repositories** from its menu.
2. Add `https://github.com/chrisgamblen/energy-summary-card` with type **Dashboard**.
3. Download Energy Summary Card and reload the frontend.
4. If a resource was not added automatically, add `/hacsfiles/energy-summary-card/energy-summary-card.js` as a **JavaScript module** under dashboard resources.

## Manual installation

1. Download `energy-summary-card.js` from a [release](https://github.com/chrisgamblen/energy-summary-card/releases).
2. Copy it to `/config/www/energy-summary-card/energy-summary-card.js`.
3. Register `/local/energy-summary-card/energy-summary-card.js?v=1.0.2` as a **JavaScript module** in dashboard resources.
4. Reload the frontend. Update the version query when replacing the file.

## Configuration

```yaml
type: custom:energy-summary-card
cost: sensor.net_electricity_cost_today
rate: sensor.octopus_tariffs_actual_import_current_rate
export_rate: sensor.octopus_tariffs_export_current_rate
solar: sensor.sigen_plant_pv_power
grid: sensor.sigen_plant_grid_active_power
battery: sensor.sigen_plant_battery_power
battery_soc: sensor.sigen_plant_battery_state_of_charge
home: sensor.sigen_plant_consumed_power
circuits:
  - entity: sensor.cu_house_power
    name: House
  - entity: sensor.cu_kitchen_power
    name: Kitchen
  - entity: sensor.cu_cabin_power
    name: Cabin
    included_in: sensor.cu_kitchen_power
tap_action:
  action: navigate
  navigation_path: /energy
```

| Option | Required | Description |
| --- | --- | --- |
| `cost` | yes | Today's net cost. A currency code unit (`GBP`, `EUR`…) is formatted for your locale. Negative means earned. |
| `rate` | | Current import rate, shown under the cost. `p/kWh` shows as `14.1p/kWh`. |
| `export_rate` | | Current export rate, shown while exporting. |
| `solar` | | Solar power. Leave out to hide the solar node. |
| `grid` | yes | Grid power, positive when importing. Set `invert_grid: true` if your sensor is the other way round. |
| `battery` | yes | Battery power, positive when charging. Set `invert_battery: true` if yours is positive when discharging (as the Energy dashboard's battery power convention is). |
| `battery_soc` | yes | Battery state of charge in %. |
| `home` | yes | Total home power. |
| `circuits` | | List of `{entity, name, included_in, color}` for the home ring. `included_in` names another circuit in the list whose reading already includes this one. `color` accepts a theme colour name (`cyan`), a `--variable` or a CSS colour. |
| `show_values` | | Show each circuit's kW in the legend. Default `false`. |
| `show_other` | | Add an *Other* segment for home power the circuits don't account for. Default `false`. |
| `invert_grid`, `invert_battery` | | Flip a sensor's sign. Default `false`. |
| `tap_action` | | Standard Home Assistant action, for example navigate to your energy dashboard. |

Power sensors can be in W, kW or MW. Flows under 0.05 kW count as idle.

The layout is drawn at 420 × 212 and scales to the card's width, so give it room: in a sections view it takes the full section width by default. Set `grid_options: {columns: …}` to size it.

## Development

```sh
node --test test/card.test.cjs
```

## Releasing

Bump `VERSION` in `energy-summary-card.js`, add a matching `## vX.Y.Z` section to `CHANGELOG.md`, and push to `main`. The Release workflow runs the tests and publishes the release with that changelog section as its notes. Nothing is published if the version already has a release.
