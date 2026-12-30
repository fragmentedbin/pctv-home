<p align="center">
  <img src="docs/images/logo.svg" width="120" alt="PCTV Home logo">
</p>

<h1 align="center">PCTV Home</h1>

<p align="center">
  <b>Turn any Windows PC or Mac into a smart TV.</b><br>
  A big-screen home for YouTube, Netflix, Disney+, Vidio and any website, controlled from your phone.
</p>

<p align="center">
  <a href="https://github.com/fragmentedbin/pctv-home/releases"><img alt="Download" src="https://img.shields.io/github/v/release/fragmentedbin/pctv-home?label=download&color=6d5dfc"></a>
  <a href="https://github.com/fragmentedbin/pctv-home/actions/workflows/build.yml"><img alt="Build" src="https://github.com/fragmentedbin/pctv-home/actions/workflows/build.yml/badge.svg"></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS-555">
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-free%20for%20personal%20use-0d9488"></a>
</p>

<p align="center"><img src="docs/images/home.jpg" alt="PCTV Home screen" width="860"></p>

## Why

A laptop or mini-PC plugged into a TV is a great media player, until you have to get up and use a mouse. PCTV Home gives it a proper TV interface and turns your phone into the remote. Nothing to install on the phone; it's a web page you add to your home screen.

## Features

- **TV home screen** with your apps as big tiles, real app icons, and a background that follows the app you highlight
- **Phone remote** (iPhone and Android): D-pad, OK, Back, Home, play/pause, volume, mute, a touchpad, and a keyboard
- **Keyboard pops up by itself** when a text field is selected on the TV (email, password, search), and one-time-code fields get your phone's SMS code suggestion
- **D-pad works on normal websites** such as Netflix, Disney+ and Vidio: a focus ring, real hover previews, and row scrolling
- **YouTube's TV interface** (youtube.com/tv) in full screen
- **YouTube and Netflix for you**: rows on Home with what your own YouTube recommends and, from Netflix, what you were watching followed by its suggestions. Separate for each PCTV profile. Each row fills in after you open that app signed in, and updates each time you open it. Hidden when the app is locked, and you can turn each one off on the phone (⏻ menu)
- **Add any website** as a tile, or just open a link once without saving it, from the TV or your phone. Type it like a browser address bar: `netflix.com`, or just words to search Google
- **Hold OK for app options**: open, move (← → to reorder) or remove an app. On the phone, hold an app in the ▦ list
- **Live TV**: free channels by country, with favourites, recent channels and a programme guide where one is published. Channels that don't work are moved out of the way automatically
- **Channel list on the phone**: search channels or programmes, tap to watch on the TV
- **Mirror**: see the TV's page live on your phone and tap it directly. Made for sites like Netflix that are designed for a mouse. Zoom with two fingers, or use it full screen. Copy-protected video can be black on the phone
- **Sleep timer**: pause and turn the screen off, or put the PC to sleep, after 15 minutes to 2 hours
- **Profiles**: everyone gets their own apps, sign-ins, Live TV favourites and history. The whole look, TV and phone, takes the colour of the profile in use
- **No hijacking ads**: a site can't send the TV to another site by itself or open pop-ups. Links you press still work, sign-in windows too, and your phone shows what was stopped with an **Open** button. Switch it off with **Ad guard** in the phone's ⏻ menu
- **Living background**: soft shapes that rearrange into new patterns by themselves, in the colours of your profile and the selected app. It rests between moves to save power, and stands still when the system asks for less motion
- **Parental PIN**: lock apps in a profile, or ask for the PIN before a profile opens
- **PC status on both screens**: battery, Wi-Fi signal and ping, and the Wi-Fi name on the phone
- **Incognito mode** for guests: one press restarts the TV browser with an empty profile (no logins, history or cookies). Turning it off brings your accounts back and deletes everything from the session
- **Power controls**: reload the page, restart, sleep, restart or shut down the PC from your phone
- **Runs quietly in the tray or menu bar**, starts with your computer, and works without an internet account
- **Made to run as a stand-alone TV**: starts with the computer, keeps the PC awake while it is plugged in so the phone can always connect, and starts again by itself if it or the TV browser crashes
- **Screensaver with the QR code**: a dim clock and the code for the phone, moving around on black, and then the screen turns off to save power
- **The phone finds the TV again** when your router gives the PC a new address: the TV has its own name on your network, such as `pctv-482.local` (some Android phones don't support this; scan the QR code again there)

<p align="center">
  <img src="docs/images/remote.jpg" alt="Phone remote" width="260">
  &nbsp;
  <img src="docs/images/remote-apps.jpg" alt="Open apps from the phone" width="260">
  &nbsp;
  <img src="docs/images/panel.jpg" alt="Desktop control panel" width="300">
</p>

## Install

### Windows 10 / 11

| | |
|---|---|
| **Microsoft Store** *(recommended)* | Coming soon. Store apps are signed by Microsoft, so they install even with **Smart App Control** on. |
| **Installer (.exe)** | Download `PCTV-Home-…-win-x64.exe` (or `arm64`) from [Releases](https://github.com/fragmentedbin/pctv-home/releases). |

The installer isn't code-signed yet, so Windows warns about it:

- **SmartScreen** says *"Windows protected your PC"*. Click **More info → Run anyway**.
- **Smart App Control** blocks unsigned apps completely. Use the Microsoft Store version, or install from source (below).

The installer adds a Windows Firewall rule so your phone can connect on **private** (home) networks.

### macOS 12+ (Apple Silicon and Intel)

1. Download `PCTV-Home-…-mac-arm64.dmg` (Apple Silicon) or `…-mac-x64.dmg` (Intel) from [Releases](https://github.com/fragmentedbin/pctv-home/releases) and drag the app to **Applications**.
2. The app isn't notarized by Apple, so the first launch is blocked. Open **System Settings → Privacy & Security** and click **Open Anyway** next to PCTV Home.
3. Allow **Accessibility** when asked. That lets the phone remote press keys and move the pointer.

### You also need

- **Google Chrome** or **Microsoft Edge**. Streaming services need a browser with DRM (Widevine), so PCTV Home plays them in a full-screen Chrome or Edge window. Edge is already on every Windows PC.
- Your **phone and computer on the same Wi-Fi**.

## Getting started

1. Open **PCTV Home**. The control panel shows a QR code.
2. Scan it with your phone camera. The remote opens in the browser.
3. Tap **Share → Add to Home Screen** (iPhone) or **⋮ → Add to Home screen** (Android) to keep it like an app.
4. Press **Open TV Home** in the panel, or on your phone, and pick an app.

The first time you open each service, sign in on the TV. Your logins are kept.

| Remote | Does |
|---|---|
| D-pad / OK | Move and select (hold the arrows to repeat) |
| Hold OK | App options on TV Home: open, move, lock, remove · in Live TV: add to favourites |
| Back / Home | Go back · return to the home screen |
| ▶❚❚ · − 🔇 + | Play/pause · volume |
| Touchpad | Drag = move, tap = click, two-finger tap = right-click, two-finger drag = scroll |
| ⌨ | Type on the TV (pops up automatically on text fields) |
| 📺 | Live TV channels: search, favourites, tap to watch |
| ▦ | Open an app straight from the phone (hold an app to move, lock or remove it) |
| ↻ · ⏻ | Restart PCTV Home · system menu (profiles and PIN, sleep timer, incognito, sleep, restart, shut down) |

## Troubleshooting

<details><summary><b>My phone can't connect</b></summary>

- The phone and the computer must be on the same Wi-Fi. Guest networks often block devices from talking to each other ("client isolation").
- **Windows:** the Wi-Fi must be set to **Private**: *Settings → Network & internet → Wi-Fi → your network → Private network*. If you said no to the firewall prompt, run this in an admin terminal:
  `netsh advfirewall firewall add rule name="PCTV Home" dir=in action=allow program="C:\Program Files\PCTV Home\PCTV Home.exe" profile=private`
- **macOS:** allow incoming connections for PCTV Home if macOS asks.
</details>

<details><summary><b>The arrows do nothing on the Mac</b></summary>

Give PCTV Home Accessibility access: *System Settings → Privacy & Security → Accessibility*, turn on PCTV Home, then restart it from the menu bar icon.
</details>

<details><summary><b>Apps look tiny on my TV or monitor</b></summary>

Websites are made for a desk, not a couch. **TV size** in the control panel is set to **Auto** by default. It scales the kiosk so pages look the same size on any screen (150% on a 1080p TV, 300% on 4K), and it adjusts automatically when you plug in or unplug a monitor. The kiosk reopens on the home screen when that happens. You can also pick a fixed size (100–300%).
</details>

<details><summary><b>I have two screens and TV Home is on the wrong one</b></summary>

With two or more displays connected, a **Screen** button appears in the top bar of TV Home (press Up from the apps row). Pick the TV or monitor and TV Home restarts there. The choice is remembered. You can also choose it in the control panel or in the phone remote's ⏻ menu.
</details>

<details><summary><b>A site opens in my normal browser but not on TV Home</b></summary>

TV Home uses its own browser profile, so settings from your everyday Chrome or Edge (like Secure DNS) don't carry over. If your internet provider blocks a site through DNS, set **Secure DNS** in the control panel to Cloudflare, Google, Quad9 or AdGuard. TV Home restarts with it.
</details>

<details><summary><b>Netflix quality is low</b></summary>

On Windows, Netflix in Chrome is limited to 720p; Edge supports 1080p and 4K. In the control panel, set **Browser for streaming** to **Microsoft Edge**.
</details>

<details><summary><b>I forgot the PIN</b></summary>

Quit PCTV Home, open `config.json` in its data folder (Windows: `%APPDATA%\PCTV Home\data`, macOS: `~/Library/Application Support/PCTV Home/data`), delete the `"pin"` entry and start it again.

The PIN keeps children out of apps on the TV. It isn't protection against someone who can use the PC itself.
</details>

<details><summary><b>No Wi-Fi name or signal shown</b></summary>

Windows 11 24H2+ and macOS 14.4+ only share Wi-Fi details with apps when **Location** is turned on. Ping and battery still work without it.
</details>

## How it works

```
Phone (web remote) ──Wi-Fi──▶ PCTV Home app (tray / menu bar)
                               ├─ local web server: TV home screen + remote + pairing
                               ├─ native input: Windows SendInput / macOS CGEvent
                               └─ Chrome/Edge in kiosk mode, driven over DevTools (localhost only)
                                   └─ YouTube TV, Netflix, Disney+, any site…
```

Your data stays on your network. There's no account, no cloud and no tracking. Live TV downloads public channel lists ([iptv-org](https://github.com/iptv-org/iptv)) and programme guides (epgshare01.online), and tests the channels in the background. A random pairing key in the QR code keeps other devices on the network from controlling your PC; make a new one in the control panel at any time.

## Development

```bash
git clone https://github.com/fragmentedbin/pctv-home.git
cd pctv-home
npm install
npm run dev            # desktop app; restarts / reloads when you edit files
npm run server:kiosk   # headless server + kiosk browser, no Electron
npm test
```

Building installers (CI does this on every `v*` tag, see [`.github/workflows/build.yml`](.github/workflows/build.yml)):

```bash
npm run dist:win     # Windows .exe (NSIS)
npm run dist:store   # Microsoft Store package
npm run dist:mac     # macOS .dmg (ad-hoc signed)
```

The project layout, publishing steps and the Microsoft Store guide are in [docs/PUBLISHING.md](docs/PUBLISHING.md). Contributions are welcome; please read [CONTRIBUTING.md](CONTRIBUTING.md). What works for accessibility, and what does not yet, is in [ACCESSIBILITY.md](ACCESSIBILITY.md).

## Credits

YouTube TV quality and identity fixes are adapted from [VacuumTube](https://github.com/shy1132/VacuumTube) (MIT). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Support the developer

PCTV Home is free. After a week it shows a small, click-through note in a corner of the TV and sometimes asks on the phone whether you'd like to support it, pay what you want from Rp 20.000. A supporter code removes both for good. Nothing is ever blocked, and it works fully offline.

## License

PCTV Home is **free for personal and other noncommercial use** under the [PolyForm Noncommercial License 1.0.0](LICENSE).

**Commercial use** (selling it, bundling it with a product or service, using it in a business, digital signage, hotels…) needs a commercial license. Contact **Muhammad Maududy**: [muhammadmaududy4@gmail.com](mailto:muhammadmaududy4@gmail.com).

---

<sub>YouTube, Netflix, Disney+, Vidio and other names are trademarks of their owners. PCTV Home isn't affiliated with or endorsed by them. App icons are loaded from each service's own website on your computer.</sub>
