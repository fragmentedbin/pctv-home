# Accessibility

PCTV Home should be usable by as many people as possible. This page says what helps today, what doesn't work well yet, and how to tell us about a problem.

It is based on the code and on checks with a keyboard in desktop browsers. PCTV Home has **not** been audited against WCAG or tested with real screen readers, switch devices or voice control, so we don't claim conformance with any standard. If you use one of these, your report is especially useful.

## What helps today

**Several ways to control the TV**

- The phone remote has a D-pad, a touchpad and a Mirror mode, where you see the TV's page on the phone and tap it.
- The phone remote's buttons also work with a keyboard and with the plain clicks that assistive technology sends. On the OK stick, the arrow keys move and Enter is OK.
- Holding has an alternative. **App options** in the Apps list does the same as holding an app. An **Options** button, which appears when you reach it by keyboard, does the same as holding OK.
- The home screen and Live TV work with a keyboard connected to the PC: arrow keys, Enter to open, Backspace or Escape to go back.
- You can type on the phone instead of picking letters on the TV.
- On the D-pad you can tap the arrows instead of pushing the stick. The touchpad's scroll bar can sit on the left or the right.

**Screen readers**

- Apps, channels, categories and buttons have names and roles, and the highlight on the TV is real keyboard focus.
- Live TV announces the channel, what's on now, search results and error messages.
- Dialogs are marked as dialogs. On the phone, focus moves into them and back out again.
- The remote says which mode, category and timer setting is selected.

**Seeing the screen**

- **TV size** in the control panel makes everything on the TV larger, from 100% to 300%.
- The phone remote can be zoomed with two fingers, and so can the picture in Mirror mode.
- The selected item on the TV is highlighted, and keyboard focus on the phone and control panel has a clear outline.
- Main text has strong contrast: about 15:1 on both the TV home screen and the phone remote. Hint text on both is above 4.5:1.
- Animations are switched off when the system asks for reduced motion.

## Known gaps

- The Mirror picture is only an image. Nothing in it can be read aloud, and its swipe, hold and zoom gestures have no button alternative.
- Websites the D-pad can't control need the touchpad or Mirror mode, which both rely on touch gestures. A mouse or keyboard connected to the PC is the alternative.
- There is no high-contrast or light theme. Colours follow the active profile, and text keeps at least 4.5:1 contrast in each of them.
- Live TV has no captions control.
- The interface is in English only, except for the page about supporting the project.

## Websites and apps you open

Netflix, YouTube and other sites are shown as they are. Their captions, audio description and screen reader support come from the site, and PCTV Home can't add what a site doesn't offer.

## Report a problem

[Open an issue](https://github.com/fragmentedbin/pctv-home/issues) and tell us:

- what you were trying to do, and what got in the way
- where it happened: TV screen, phone remote or control panel
- your phone, browser and operating system
- any assistive technology you use, if you're happy to share that (issues are public)

Fixes for the gaps above are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).
