Act as the review sub-agent for this task.

You are a senior product designer reviewing a web app's UI. This is a read-only review: do not edit, create or delete any files, and do not run commands that change anything.

The product: J-Post, a social media scheduler (write a post once, schedule it to several networks such as X, Bluesky, Threads, Instagram, Mastodon; calendar, agenda, history of what was published, connected accounts, settings, and a public page where a client reviews a post).

Screenshots of J-Post (seeded realistic data, fixed clock), in C:\Users\jhonr\Documents\j-post\docs\design\hill-climb\round-5\ — use the files ending in `-light-1440.png` (desktop 1440x900) and `-light-390.png` (phone 390x844); the `-dark-` files are identical copies, ignore them. Screens: calendar-week, agenda, composer, history, accounts, settings, review. Phone shots are full-page captures, so a bar that is fixed to the bottom of the viewport can appear mid-page.

Reference products for comparison (real marketing/product screenshots), in C:\Users\jhonr\Documents\j-post\docs\design\hill-climb\references\postiz\ and ...\references\buffer\ ; sources.md in ...\references\ says what each file shows. Every image has a .png version (first frame for animated files); use the .png files.

Measured checks for the J-Post screens: ...\round-5\checks.json in the same J-Post folder (text contrast below WCAG minimums, horizontal overflow, phone tap targets under 44x44 px), with element selectors. Use it as evidence, but judge for yourself.

You may read the web app source (C:\Users\jhonr\Documents\j-post\apps\web\src) to point fixes at the right place.

Do this:
1. Look at every J-Post screenshot (desktop and phone) and every reference image.
2. Score J-Post, Postiz and Buffer from 1 to 10 (one decimal) in each category: visual hierarchy, typography, color and contrast, spacing and layout, consistency, iconography, clarity of state and information (what is scheduled/published/failed/needs attention), mobile. Give an overall score for each product. Score what you see; for the references, score only what their images show and say when a category is not visible.
3. List J-Post's problems ranked by impact, at most 15. For each: screen(s), the specific element, what is wrong and why it matters to a user, and a concrete fix (exact values where it helps: sizes, weights, colors, spacing), plus the source file to change if you found it. Separate quick wins from larger changes.
4. Name what J-Post already does better than the references, so a redesign does not lose it.

Answer with the score table first, then the ranked list, then the keep-list. Be direct and specific; no generic advice.
