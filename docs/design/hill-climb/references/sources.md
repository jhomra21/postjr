# Hill-climb competitor references

Real product screenshots from Postiz and Buffer's public pages, for comparing J-Post's screens against. The images are third-party, so they are git-ignored (`docs/design/hill-climb/references/*/`); this file is the committed record.

Fetch them again with `bun e2e/hill-climb-references.ts`. It reads the rows below, downloads each URL and rewrites the fetch date (UTC).

No Postiz source code is copied (it is AGPL-3.0); these are marketing screenshots only.

Neither site publishes both a light and a dark capture of the same screen: Postiz shows dark, Buffer shows light (noted per row). Neither publishes a settings screen (Buffer's help center and Postiz's docs carry none), so the analytics shots from the product pages stand in. The file extension is the real format (`.webp` files are WebP; the GIFs are animated). Every non-PNG file also gets a PNG of its first frame beside it (`postiz/calendar.webp` gives `postiz/calendar.png`), for viewers that cannot open WebP or GIF; open those.

| File | Source URL | Fetched | What it shows |
|---|---|---|---|
| postiz/calendar.webp | https://postiz.com/images/features/scheduling.webp | 2026-11-11 | Calendar with scheduled posts and composer (postiz.com home, "Schedule everywhere at once") |
| postiz/composer-editor.webp | https://postiz.com/images/features/design-ai.webp | 2026-11-11 | Post composer with the image editor (postiz.com home, "Design it with AI") |
| postiz/agents.webp | https://postiz.com/images/features/ai-agents.webp | 2026-11-11 | Agent-driven scheduling view (postiz.com home, "Work with AI agents") |
| postiz/teams.png | https://postiz.com/_next/image?url=%2F_next%2Fstatic%2Fmedia%2FTool-Organizing.bae04955.png&w=1920&q=75 | 2026-11-11 | Team workspace and channel organisation (postiz.com home, "Built for teams") |
| postiz/analytics.png | https://postiz.com/_next/image?url=%2F_next%2Fstatic%2Fmedia%2FTool-Analytics.d1755132.png&w=1920&q=75 | 2026-11-11 | Analytics charts and table, dark theme (postiz.com home, "Comprehensive analytics") |
| postiz/readme-1.gif | https://github.com/user-attachments/assets/a27ee220-beb7-4c7e-8c1b-2c44301f82ef | 2026-11-11 | Weekly calendar, dark theme (github.com/gitroomhq/postiz-app README) |
| postiz/readme-2.gif | https://github.com/user-attachments/assets/eb5f5f15-ed90-47fc-811c-03ccba6fa8a2 | 2026-11-11 | Media design modal, dark theme (README) |
| postiz/readme-3.gif | https://github.com/user-attachments/assets/d51786ee-ddd8-4ef8-8138-5192e9cfe7c3 | 2026-11-11 | Analytics cards, dark theme (README) |
| postiz/readme-4.gif | https://github.com/user-attachments/assets/91f83c89-22f6-43d6-b7aa-d2d3378289fb | 2026-11-11 | Marketplace list with filters, dark theme (README) |
| buffer/composer.png | https://buffer.com/cdn-cgi/image/width=1920,quality=75,format=auto/img/homepage/publish-composer.webp | 2026-11-11 | Create Post composer with channel picker and date/time popover, light theme (buffer.com home, Publish) |
| buffer/calendar.png | https://storage.ghost.io/c/6d/21/6d217297-aa70-41fe-b68d-e29e411dd3ed/content/images/2026/07/buffer-social-media-calendar-1.png | 2026-11-11 | Calendar and queue (Buffer blog, social media calendar guide) |
| buffer/collaborate.png | https://buffer.com/cdn-cgi/image/width=1920,quality=75,format=auto/img/homepage/collaborate.webp | 2026-11-11 | Team approval and collaboration (buffer.com home) |
| buffer/analytics-home.png | https://buffer.com/cdn-cgi/image/width=1920,quality=75,format=auto/img/homepage/insights.webp | 2026-11-11 | Analytics (buffer.com home, Insights) |
| buffer/analytics-one-view.png | https://buffer.com/cdn-cgi/image/width=1920,quality=75,format=auto/img/feature-pages/insights/feature-one-view.webp | 2026-11-11 | Analytics in one view (buffer.com/analyze) |
| buffer/analytics-simple.png | https://buffer.com/cdn-cgi/image/width=1920,quality=75,format=auto/img/feature-pages/insights/feature-simple.webp | 2026-11-11 | Simple analytics report (buffer.com/analyze) |
| buffer/analytics-transparent.jpg | https://buffer.com/cdn-cgi/image/width=1920,quality=75,format=auto/img/feature-pages/insights/feature-transparent.webp | 2026-11-11 | Post-level analytics (buffer.com/analyze) |
