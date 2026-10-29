# The demo video

The video is made from the real app, on demo data (not your data):

```bash
npx tsx video/narrate.ts   # narration: each sentence in its own file, in the macOS Ava voice
npx tsx video/record.ts    # recording: demo servers + Chrome, about 3.5 minutes in real time
npx tsx video/build.ts     # assembly: ffmpeg, video + narration + music
```

- The script, titles and text: `video/scenes.ts` (and a readable version in `script.md`).
- The output: `video/out/Run Tracker demo.mp4`, plus a version without music.
- A better voice: System Settings → Accessibility → Spoken Content → System Voice → Manage Voices → download **Ava (Premium)**, then run the three steps again. The script picks it up on its own.
- Requires: ffmpeg (`brew install ffmpeg`) and Google Chrome.
