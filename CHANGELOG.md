# Changelog

## v1.0.2

- Flow row: solar and grid labels sit outside their icons, so every line ends on an icon.
- Dots on the line up to home are coloured by what is powering the house right now (solar first, then battery, then grid), shared out in proportion.
- The battery ring's empty track uses the divider colour, so a nearly empty battery still shows its ring.

## v1.0.1

- Default width in sections views is now the full section width (12 columns) instead of half, so the card no longer renders small. It still scales to whatever width you give it.
- The visual editor's starting config skips "inverted" sensors and prefers a consumption sensor for home.

## v1.0.0

First release.

- Today's net cost as the headline, shown as "Earned today" in the success colour when it goes negative.
- Current import rate and a plain-words status ("Charging from grid", "Exporting to grid", "Running on battery"…); export rate while exporting.
- Live flow with animated dots: solar and grid into the battery hub, battery hub up to home. Dot speed follows power; grid dots reverse when exporting.
- Battery ring shows state of charge: green charging, teal discharging, grey idle; amber under 40% and red under 20% when not charging.
- Home ring split by circuit, with `included_in` subtracting downstream circuits like the Energy dashboard's upstream setting. Optional `show_values` and `show_other`.
- Scales to its column width; theme colours only; visual editor.
