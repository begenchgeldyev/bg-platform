# Project scenes

The 4:3 animations are WebP derivatives of the owner's supplied scenes. The
wide assets below use the same scenes with separately supplied designer layers.
Existing `*-pixel.png`, AVIF and static WebP files remain the 4:3 static image
pipeline. The explicit mapping in `project-art.ts` opts in only those three PNG
URLs. Uploads and owner-editable image previews are not enhanced.

| Project | Supplied original | Original bytes | Card, 480×360 | Historical input, 960×720 | Loop duration |
| --- | --- | ---: | ---: | ---: | ---: |
| pantheon | `Desktop/download.webp` (preferred first version) | 4,686,800 | 213,098 | 444,220 | 5,999 ms |
| bg-platform | `Desktop/bg-platform.webp` | 4,501,196 | 192,066 | 885,650 | 7,999 ms |
| Interpreter | `Desktop/interpreter.webp` | 27,873,922 | 595,824 | 1,382,350 | 7,999 ms |

Originals are 1448×1086; keep them outside the repository. The pantheon scene has
90 frames at 15 fps; the other sources have 192 frames at 24 fps. All outputs loop forever
(`ANIM` loop count 0). The encoder merges one identical bg-platform card frame
into an 83 ms hold (191 frames total); the other frame counts are unchanged.
FFmpeg's millisecond timebase makes the two 8-second scenes 1 ms shorter.

## Encoding

No app dependencies or runtime encoder are required. For a future re-encode, use
Pillow's animated WebP decoder to stream each composited RGB frame into FFmpeg
(FFmpeg's installed WebP decoder does not reliably accept animated WebP input).
Use 15 fps for pantheon, 24 fps otherwise. Do not feed a single first frame.
This recipe reproduces the card animations and the historical 960×720 files
used as timing inputs. Project pages now use the wide assets below.

```sh
ffmpeg -hide_banner -loglevel error -y \
  -f rawvideo -pixel_format rgb24 -video_size 1448x1086 -framerate "$FPS" -i pipe:0 \
  -vf "scale=$WIDTH:-1:flags=lanczos" -c:v libwebp_anim \
  -quality "$QUALITY" -compression_level 6 -loop 0 "$OUTPUT"
```

`WIDTH=480 QUALITY=78` for cards; `WIDTH=960 QUALITY=82` for the historical
inputs. Iterate the source's `n_frames` with `seek(index)` and write
`convert('RGB').tobytes()` to the process stdin. Check frame count, dimensions,
duration and loop count with Pillow after encoding, and compare decoded samples
against the source at the same size.

## Wide project scenes

Project detail pages use the 1440×720 `*-wide.webp` stills and
`*-wide-motion.webp` animations. Card animations remain 480×360. The 960×720
animations are historical inputs only and are not used for page playback.

| Project | Wide still (bytes) | Wide motion (bytes) | Frames | Loop duration |
| --- | ---: | ---: | ---: | ---: |
| pantheon | 173,190 | 976,540 | 90 | 5,999 ms |
| bg-platform | 160,054 | 1,381,444 | 192 | 7,999 ms |
| Interpreter | 176,422 | 2,725,076 | 192 | 7,999 ms |

To reproduce them from the repository root with Pillow 13.0 and libwebp 1.6:

1. Keep the three original animations at the Desktop paths in the table. Use
   `git show d58bcec:apps/site/public/projects/<name>-pixel.png` for the still
   masters, or the committed `*-pixel.png` if that revision is unavailable.
2. Keep the designer’s 660×330 RGBA PNGs in
   `.slim/deepwork/project-detail/layers/<name>/`: `world.png`, `front.png`, and
   one numbered action layer per source frame (`000.png` through `089.png` for
    pantheon, `000.png` through `191.png` for the other two).
3. Run `python3 -B -u .slim/deepwork/project-detail/encode/encode.py`. The
   encoder builds and validates the assets before publishing them. Pass project
   names to regenerate only those pairs. The encoder and layers are local
   production inputs, not runtime dependencies.

Resize each designer layer to the full canvas with nearest-neighbor sampling.
Over `world.png`, composite the complete source scene resampled with Lanczos
to 960×720 at `(240, 0)`, then composite `front.png` and, for motion only, the
matching numbered action layer. The stills use WebP quality 90, method 6. All
three animations fit below 3,000,000 bytes at quality 86 using libwebp method 4
without forced keyframes (`kmin=0`, `kmax=0`). For a future re-encode, try WebP
quality 86, 82, 78, 74, 70, 65, then 60, keeping the first result below
3,000,000 bytes. For pantheon, try to stay below 1,250,000 bytes; keep the best
result below 3,000,000 bytes if the smaller target is not met by quality 74.
Frames are composited and submitted one at a time.
The corresponding `*-pixel-motion-960.webp` supplies the exact per-frame
durations, including the final hold. Validate that the wide animations decode
with those durations, 90/192/192 source frames, and loop count 0. If libwebp
combines an exact duplicate frame, verify that the merged hold retains both
durations. None of the current wide animations merged frames.

## Playback

Animation URLs are inert data attributes until the static image is decoded and
visible: cards autoplay on desktop and touch at 1% visibility, project pages at
35% visibility. No hover or focus is required. Reduced motion disables both.
The animation appears over the still only after it decodes. Scrolling offscreen,
hiding the document, enabling reduced motion, or replacing the image removes
the animated source and node rather than merely hiding them. Reactivation
creates a fresh image (encoded bytes may come from browser cache). Errors retain
the still without retries until a fresh frame is mounted.
