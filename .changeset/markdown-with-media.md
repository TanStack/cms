---
'@tanstack/cms-core': minor
'@tanstack/cms-api': minor
'@tanstack/cms-ui-react': minor
---

Embed images and videos in Markdown fields.

Set `media: true` on a `markdown` / `textarea` / `richtext` field to show an
"Insert media" control in the editor. Authors can upload or pick an image or
video from the media library and embed it; images insert as `![alt](url)` and
videos as `![alt](url.mp4)`.

The media library now accepts video uploads (MP4/M4V, QuickTime, WebM, Ogg) —
sniffed from magic bytes like images, served without raster transforms, and
reachable through the new `uploadMedia` operation (image **or** video data URL).

A shared, media-aware Markdown renderer (`Markdown`, `isVideoUrl`) powers the
editor preview, on-page editing, and public rendering: a Markdown image whose
URL points at a video renders as a `<video controls>` element rather than an
`<img>`, with no raw HTML.
