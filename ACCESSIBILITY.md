# Accessibility

PCTV Home should be usable by as many people as possible. This page says what helps today, what doesn't work well yet, and how to tell us about a problem.

It is based on a read through the code. PCTV Home has **not** been audited against WCAG or tested with screen readers, switch devices or voice control, so we don't claim conformance with any standard.

## What helps today

**Several ways to control the TV**

- The phone remote has a D-pad, a touchpad and a Mirror mode, where you see the TV's page on the phone and tap it.
- The home screen and Live TV also work with a keyboard connected to the PC: arrow keys, Enter to open, Backspace or Escape to go back.
- You can type on the phone instead of picking letters on the TV.
- On the D-pad you can tap the arrows instead of pushing the stick. The touchpad's scroll bar can sit on the left or the right.

**Seeing the screen**

- **TV size** in the control panel makes everything on the TV larger, from 100% to 300%.
- The selected item on the TV is highlighted.
- Main text has strong contrast: about 18:1 on the TV home screen and 16:1 on the phone remote.
- In Mirror mode you can pinch to zoom in on the TV's page.

**Labels**

- Many icon-only buttons on the phone remote have text labels for screen readers, and short status messages are marked so they can be announced.

## Known gaps

**Screen readers**

- The TV home screen and Live TV are not built for screen readers. Live TV's channels and groups have no roles, and its highlight is not real keyboard focus, so moving through the list is not announced.
- Dialogs and sheets are not marked as dialogs.
- The D-pad / Touchpad / Mirror switch doesn't say which mode is selected.
- The Mirror picture is only an image. Nothing in it can be read aloud.

**Phone remote**

- Back, Home, volume and the D-pad arrows react to touch, not to a standard click. They may not work with a keyboard, switch control or some screen readers.
- Page zoom is turned off in the remote's page.
- Holding, swiping and pinching have no button alternative everywhere.

**Seeing the screen**

- Animations don't follow the system's "reduce motion" setting.
- There is no high-contrast or light theme.
- Some small hint text on the phone is below the 4.5:1 contrast that WCAG AA asks for. The touchpad hint is the lowest, at about 2.8:1.

**Hearing and language**

- Live TV has no captions control.
- The interface is in English only.

## Websites and apps you open

Netflix, YouTube and other sites are shown as they are. Their captions, audio description and screen reader support come from the site, and PCTV Home can't add what a site doesn't offer.

## Report a problem

[Open an issue](https://github.com/fragmentedbin/pctv-home/issues) and tell us:

- what you were trying to do, and what got in the way
- where it happened: TV screen, phone remote or control panel
- your phone, browser and operating system
- any assistive technology you use, if you're happy to share that (issues are public)

Fixes for the gaps above are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).
