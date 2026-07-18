# Fields of Gold for Pebble

Fields of Gold is a digital Pebble watchface built around four supersized,
photo-filled digits. The selected image remains vivid inside the numbers and is
darkened behind them, keeping the time readable without hiding the picture.

It supports every color platform in Pebble SDK 4.17:

- Basalt — 144×168 rectangular
- Chalk — 180×180 round
- Emery — 200×228 rectangular
- Gabbro — 260×260 round

## Features

- Six included photo backgrounds
- Custom photos selected on the phone
- Direct HTTPS image URLs as a cross-platform input option
- Adjustable background shade from 0–100%
- Automatic 12/24-hour formatting
- Platform-specific digit sizes for efficient rectangular and round layouts
- Battery-friendly minute updates

## Build

Install Pebble SDK 4.17 and Node.js/npm, then run:

```sh
npm ci
pebble build
```

The installable bundle is written to `build/fields-of-gold-pebble.pbw`.
All runtime images and digit masks are committed to the repository; a normal
build does not require any asset-generation step or external source directory.

To install in an emulator:

```sh
pebble install --emulator emery
```

Replace `emery` with `basalt`, `chalk`, or `gabbro` to test another target.

## Configuration

The settings page uses the maintained Rebble fork of Clay. Users can choose one
of the six presets, adjust the shade, or prepare a custom image.

Two custom-image inputs are available:

- **Photo file** uses the phone app's native file-picker integration. Availability
  depends on the host app and phone OS version.
- **Direct image URL** accepts a public HTTPS link and works through the settings
  WebView. The image host must allow cross-origin browser access.

When direct loading is blocked, the page offers an explicit retry through
`wsrv.nl`. That compatibility service receives and may cache the supplied URL,
so it must only be used for public images—never private, authenticated, or signed
links. HTML share pages are not direct image URLs and may fail.

The phone center-crops the image to the connected watch, previews it, selects up
to 16 Pebble RGB222 colors, dithers it, and packs it as a compact 4-bit bitmap.
Only this converted watch-sized image is cached; the source URL is not stored by
the watchface.

## Photo transfer and storage

Custom images use a sequential, checksummed AppMessage transfer with bounded
retries and validation on both sides. Partial or mismatched images are rejected,
and the last preset remains visible while a valid phone-backed image is pending.

The watch queries its persistence capacity at runtime. When enough space is
available, it stores the converted image in 256-byte values using two recovery
slots and a commit marker written last. On firmware with less capacity, the phone
keeps a copy and resends it after the watchface starts or reconnects.

## Rendering

The renderer keeps one adaptive 4-bit background and shares digit masks when the
same numeral appears more than once. A single optimized framebuffer pass
preserves photo colors inside the digits and applies the selected shade
everywhere else. A blue-noise threshold map makes the limited RGB222 shade steps
read as fine grain instead of a repeating grid. Round displays use per-row
framebuffer bounds, so rendering stays inside the circular pixel region.

Preset backgrounds are released as the watchface loses focus. Image loading and
the first full-frame redraw are deferred for 100 ms after focus returns, leaving
launcher and menu transitions responsive; a lightweight time-only frame is ready
first when a new process launches. Custom photos remain resident across short
focus changes because firmware with limited persistence may otherwise need the
phone to resend them.

## Assets and release material

App Store material is in `appstore/screenshots/`: four fixed-time PNGs and one
four-frame GIF for each supported platform. Store icons are `icon_80x80.png` and
`icon_144x144.png`; the native watch menu icon is
`resources/images/menu_icon~color.png`.

The optional asset tools require Python 3 and Pillow:

```sh
python3 -m pip install Pillow

# Regenerate platform photos and digit masks from a compatible source directory
python3 tools/convert_assets.py --source /path/to/source-assets

# Regenerate the two store icons from the reviewed rectangular screenshot
python3 tools/create_app_icons.py

# Regenerate the native 25×25 watch menu icon
python3 tools/create_menu_icon.py
```

Before redistributing regenerated photo assets, confirm that you have the rights
to the supplied source images.

## License

The watchface source code is available under the [MIT License](LICENSE).
