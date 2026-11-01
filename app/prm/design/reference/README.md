# Reference artboards

These are the canvas artboards as markup. Read them for sizes, colours and copy, not as code to ship.

- `<x-dc>`, `<helmet>`, `<sc-for>`, `<sc-if>`, `{{holes}}` and the `<script type="text/x-dc">` block are canvas syntax. Ignore them.
- Data for each loop is in the `renderVals()` script at the bottom of each file. That is mock data, not the schema.
- Bracketed copy such as "[Talk title]" or "[Venue, city]" is a placeholder for real data.
- Inline hex values map to tokens in `../tokens/theme.css` (for example `#003e53` → `sea`, `#fef6cc` → `sun-tint`).

| File               | Route                                   |
| ------------------ | --------------------------------------- |
| Main.dc.html       | /people                                 |
| Person.dc.html     | /people/:id                             |
| Event.dc.html      | /events/:id                             |
| Ask.dc.html        | /ask                                    |
| Stale.dc.html      | /stale                                  |
| Mobile.dc.html     | phone layout: event context + quick log |
| Components.dc.html | shared components and states            |
