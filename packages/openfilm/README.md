# hhai-studio

The open source AI video agent: films as web pages, the manual that teaches your coding agent to make them, the
`hhai-studio` command (still `openfilm` too, as an alias), and Studio, the editor to change anything in them.

Ask Codex, Claude Code or any coding agent to make a film. It writes the film as web pages (`film.html` cuts them
together with footage, pictures and sound), and Studio, a local editor in your browser (Chrome or Edge: films are drawn with Chromium), shows it taking shape. Then
change anything you like, by hand or by asking.

## Animation, today

Studio animates a clip, never a track. A clip's motion (`translate`, `scale`, `rotate`, `opacity`), speed, time remap,
volume curve, pan and effect parameters each read as a keyframe channel through one model
(`studio/ui/src/lib/keyframe-model.ts`); each channel names its clock — clip time, clip-local source time or source
time — so a key dropped at the playhead lands on the frame that was on screen. Preview and export read the same
channels: motion is written as the film's `@keyframes`, volume as `volumecurve` and speed as `speedcurve` (SPEC.md
§1), and effects carry their own per-parameter keyframes in the clip's `fx` data.

Track-level volume and opacity control lines and spatial motion paths are reserved model extension points, not
features: `studio/ui/src/lib/animation/track-channels.ts` fixes their shape and reports them unimplemented, and
`film.html` has no attribute for either. Keyframes are edited with the actions in Settings → Shortcuts — the OpenFilm,
Premiere Pro and Final Cut Pro X schemes in `studio/ui/src/lib/keymap.ts` — and the timeline's keyframe lane keeps its
own Backspace/arrow keys while it has focus.

## Install

Requires Node 22.2+ and ffmpeg, on macOS, Windows or Linux; the first run downloads a headless Chromium.

```sh
npx skills add Daihao-H/hhaistudio
```

Then ask your agent for a film. If your agent has no skills, tell it: "Run `npx -y hhai-studio@latest` and follow the
manual it prints."

## Commands

```sh
openfilm                          # the manual, and the skills it names: all an agent needs to know
openfilm open   [folder | url]    # show a film in Studio (a GitHub address fetches it first)
openfilm look   [what] [t | a-b]  # check the film, a page or a media file
openfilm render [a-b]             # the MP4; --4k, --blur, --alpha
openfilm get    [what]            # voice-over, music, sound effects, transcripts, images, video, from your services
openfilm doctor                   # what this computer has for HHAIStudio, to paste into an issue
```

`MANUAL.md` (in this package) is what `openfilm` tells your agent, and `SPEC.md` is the film format, for anyone
building a player, renderer or editor. Settings, how it works and the source:
[github.com/Daihao-H/hhaistudio](https://github.com/Daihao-H/hhaistudio).

## License

[MIT](LICENSE). The HHAIStudio name and logo are trademarks: see [TRADEMARK.md](TRADEMARK.md).
