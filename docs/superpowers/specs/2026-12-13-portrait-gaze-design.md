# Home page portrait: eyes follow the cursor

On both English and Russian home pages, the pixel-art portrait stays beside the owner's name. Only the eyes look toward the mouse, wherever it moves on the page.

## Interaction

Use eight compass directions plus the original forward gaze. Shift the pupils in whole pixels within the eyes, keeping the rest of the artwork identical. Discrete positions keep the small portrait sharp. Center the gaze when the pointer is over the eyes or leaves the window. Keep the existing 150 ms hover blink: closed eyelids take priority, then the eyes show the current gaze.

## Implementation

Use the existing portrait as the default. Add directional eye artwork for the home page only. A small client-side handler maps the mouse position relative to the eyes to a direction, updating the portrait only when the direction changes. Recalculate on scroll or resize and handle navigation back to the home page without duplicating listeners. If the artwork or script fails to load, the original portrait remains visible.

Ignore touch input. When reduced motion is enabled, show the original centered portrait without tracking or blinking, including when the preference changes while the page is open.

## Verification

Check that all directional frames differ from the original only inside the eyes. In the browser, verify the gaze in opposite and diagonal directions, centering on pointer exit, the hover blink and recovery, reduced motion, and navigation in both languages. Inspect the portrait at its displayed size to confirm that the eyes read clearly and the face stays still.
