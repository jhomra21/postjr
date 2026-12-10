# PostJr design rules

Rules for anyone building or changing PostJr's UI, with the reason for each. They come from the owner's decisions and from what blind design reviews found again and again (docs/design/hill-climb/reviews/). The visual style (Ferry: Fraunces and Work Sans, sand ground, sea blue as the one hue, rust only for failures, weeks starting Monday) is recorded in docs/design/web-redesign.md under "Owner decisions"; its tokens live in apps/web/src/styles.css.

## Principles

- **Fix a UI problem in the shared part that draws it, never with a page-only override.** The shared parts are the type roles and the row anatomy in `apps/web/src/styles.css`, the primitives in `ui/*`, `components/Account.tsx`, `Badge` and `PostChip`, `PostEntry`, and `PageBody`.
  Why: patches move a problem from one screen to the next; a fix in the shared part improves every screen that uses it, so the UI can grow.
  <!-- 2026-11-12: "stop doing blind fixes. Let's tackle all the problems ... at their root. Not band-aid or patches, fix root issues so that our UI can grow and get better" -->

## Layout

- **A page's column (header included) sits centered in the space beside the sidebar, at its template's width (`page-narrow`, `page-split`, `page-rail`, `page-list` in styles.css); only the calendar fills the width. From 1600px each template grows (list 1440, Accounts 1280 with a 420px side column, Settings 1200), so a large screen keeps some margin but not most of it. On a list page with an aside, the aside starts level with what it sits beside: the Agenda's Drafts heading with the title and its card with the first main-column card, History's "Copies by account" with the list, its tabs and search running over both columns.**
  Why: left-aligned columns left all of a wide screen's spare room on the right, and every page looked lopsided.
  <!-- 2026-11-14: "Why do most of our pages have so much extra space on one side, right side ... it doesnt feel balanced" -->
  <!-- 2026-11-19: owner: "we overdo it and it looks too spacious, too big" / "move drafts text and select out of the box" / "put to the right side of agenda when there's enough space" -->

- **Accounts is two columns from 1200px: connected accounts at the left (520px or more) with Groups under them, "Add an account" in a 360px column at the right; below that, one column. Groups appears only once a group exists; until then "New group" in the header is the way in. The header holds the account count ("2 accounts · 1 needs reconnecting"), then "New group" (secondary), then "Add account" (primary); on a phone the title and both buttons share the top row (the buttons drop their plus icon) and the count goes under the title; "Add an account" has no visible heading, since its Connect buttons say what it is for; there is no List/Board switch (the board is shelved until the owner returns to it). A group card has its name on a full-width line and "Manage group" in its footer. Row links ("7 scheduled", "View 2 failed posts") are underlined with a 3px offset. In "Add an account" the name and its help text wrap in the left column; Connect stays at the right edge, level with the name, on one line.**
  Why: one long column buried Groups and the add list under every account; a link drawn as plain text is not found; a Connect button that wrapped under its help text sat at a different place in every row.
  <!-- 2026-11-13: owner decision, round 20: "Accounts on desktop: two columns (connected accounts left; Groups and 'Add an account' right)." -->
  <!-- 2026-11-15: "for mobile, at the top we should have account and new group and add account buttons next to each other up there and not account and two buttons under it" -->
  <!-- 2026-11-15: "remove the [2 accounts] text under accounts title and then just put maybe a account number counter ... next to new group and then also remove the add an account text. It's already visually clear what that section is for." -->
  <!-- 2026-11-14: "remove the group section in accounts ... put that somewhere else once a user creates a group"; an empty Groups heading at the top of the side column looked out of place. -->
- **Settings shows one section per tab (`/settings?section=`); from 1024px the tabs are a left rail beside the section, on a phone one selector. Destructive actions sit in a Danger zone row at the bottom of the Account section and open a confirmation dialog; they are never a tab. Sign-in methods stay in the Account section, and each one has its own action on its row ("Link Google", "Add passkey"). An account signs in with at most one of GitHub or Google: once one is linked the other is not offered, and the server refuses it.**
  Why: tabs keep each section short; a delete action does not belong beside routine settings.
  <!-- 2026-11-12: "Keep tabs, add Danger zone"; round 12: owner kept sign-in methods in Account with per-row actions; 2026-11-13: "Settings: section tabs become a left rail on desktop." -->
- **Connected agent grants show their approved and last-used dates, sort by recent use, and can be revoked as a group only when unused for 30 days or never used for over a day.**
  Why: owner, 2026-11-16: "There's a lot of entries with the same names, and when users can't differentiate".
- **The composer is one page: on desktop the canvas with the editor docked over it; on a phone the editor in flow. The tray docks over the canvas; on a phone it is the page. There is no Write/Canvas switch. The canvas shows a clear dot grid and names itself beside its zoom controls ("Canvas · drop images, videos or notes here…").**
  Why: two views of one composer made people choose a layout before writing, and every feature had to be built twice. A faint, unnamed canvas read as page background, not a place to keep files.
  <!-- 2026-11-14: "It's also hard to tell that it's a canvas, so maybe we should have some text showing that it is a canvas" -->
  <!-- 2026-11-12: "For new post I don't want Write and Canvas, I just want Canvas. If there are any features exclusive to Write, put them in Canvas. We shouldn't have two options." / "If phones can't use canvas then they use just the composer, but desktop shouldn't see two options." -->
- **The composer is a tray of five zones in one order at every width: the title row with the post's own actions (Save draft with its save icon and the "…" menu, outline buttons of one height, 8px apart; on a phone Drafts joins them), the recipients ("To", then one tab per version), the thread, notices, and the send zone. A writing card holds only content: the text, its media, and a message bar with Attach media at the left and the counter at the right. It has no divider. The tray has one, above the send zone. Nothing in the composer changes place by window width; controls wrap or shorten their labels by the room their container has. Help text and rarely used actions ("Ask a client to approve…", Delete) live in the "…" menu.**
  Why: recipients, versions and send controls inside the card made it a form with a text field in it, and a second layout under 768px moved the time away from the button that uses it.
  On a desktop the drafts rail is the page's right column, clear of the sidebar; closed, its Drafts button sits at the screen's top-right corner, where the rail opens, level with the rail's header.
  Why: the rail beside the sidebar stacked two panels on the left, and a Drafts button on the post read as part of the post rather than the panel it opens.
  <!-- 2026-11-25: owner: "make drafts open in from the right side ... so that they don't interfere with the existing left sidebar" / "move the draft button ... at the very right edge ... like that's where the draft thing comes out of" -->
  <!-- 2026-11-15: "it looks like we have two different designs, one for smaller screens and one for normal screens" / "The composer is for the text ... for the media ... I think account selections should move out of it. Also, stuff like shared copy, customize per account" / "save draft can also move out of the composer because it's for the post itself and maybe we add an icon like a floppy disk" -->
  <!-- 2026-11-14: "our composer doesn't look balanced ... all the rows on the bottom are kind of doing too much and could be combined" -->
- **A reply is its own writing card under the post it answers, joined by a line that carries its timing ("Right away", "After 30 minutes"). The timing is a quiet control sitting on the line (a clock over the line, the label, a chevron, sized to its label, no border), with 8px between it and each card. Each card takes its own media, and a dropped file goes to the card under the pointer. The control is "Add reply"; cards are "Reply 1", "Reply 2".**
  Why: parts drawn as rows of one card did not read as posts, and "Add to thread" named a container, not the act.
  <!-- 2026-11-16: "It seems to look really tight, especially between each post and the right-of-way thing ... It looks so cramped." The bordered select left 3px to each card and read as a form row. -->
  <!-- 2026-11-15: "when we press add to thread, it should add another composer ... with some visual like line or something connecting them ... the reply can also include its own media" -->
- **Anything that shows a post (a row, a calendar card, a popover) also shows where it goes, at least as network marks, at every width. It is never screen-reader-only at common widths.**
  Why: "which network is this going to?" is the first question about a scheduled post. Hiding the accounts at 1440px to fit a state word made every reviewer rank the calendar last.
  <!-- 2026-11-12: round 11 reviews, all four -->
- **A compact account summary (calendar cards, list rows) draws separate 20px network logos with a 4px gap, never overlapping, then the first handle and one "+N" for the rest (`AccountSet`). A week-calendar card with too little room before the next post shows the logos alone and one or two lines of the post, so nearby posts stay cards instead of folding. Photos appear only where an account is the subject (account-management rows), at 24px and up with a network badge of at least 12px.**
  Why: one person's accounts all share the same face, so a 7px badge was the only clue to the network and nobody could read it; overlapping marks plus a second count read as two sets.
  <!-- 2026-11-12: owner decision after round 12 reviews (both Opus runs); owner chose logos in compact row summaries after round 16; 2026-11-13: owner approved compact week cards that drop the handle -->
- **YouTube is always its own full icon (red play button, white triangle, never recoloured or redrawn), at least 20px tall (29px wide), beside the account's photo or name and never as a badge on the photo. `YouTubeIcon` clamps its height to 20px, so no caller can shrink it; a YouTube account in a row is its photo (or initial) with no badge, then the icon, then the name. Where other networks get a 20px logo or a disc, YouTube gets this icon, and rows, chips and cards make room for the wider mark. The site draws it the same way.**
  Why: YouTube's API review (III.F.2a) asks for the unmodified icon at 20px or more; a 12px icon, or one shrunk into a badge on a photo, fails it.
  <!-- 2026-12-09: owner decision after YouTube's API compliance review, III.F.2a -->
- **A set (a post's recipients, a group's members) appears in one control. Recipients are chips on one line, with the chips that do not fit folded behind one "+N"; there is no extra text line listing the networks.**
  Why: each chip already carries its network badge; repeating the set as chips, a text line and a list makes the reader compare three copies.
  <!-- 2026-11-12: owner agreed with the recommendation (Opus r11: recipients shown three times) -->
  In the composer "To", the label and "Add recipient" stay fixed at the start of a single-height row, followed by the chips that fit and one "+N" control for the rest. Every visible chip has its remove button. Both controls open the same picker, whose panel stays anchored to the fixed Add recipient control; the version row reserves its height before it appears.
  Why: account changes used to wrap chips and move the picker trigger and editor, while adding a second account inserted a version row. Reserving the row and pinning its trigger keep the editor in place.
  <!-- 2026-11-20: owner: "every time we select an account or unselect one ... everything moves and it shouldn't ... it's its own area. There should be no layout shift" -->
  <!-- 2026-11-14: "On mobile, the 'To' label and the dotted 'Add recipient' button are super separate ... things look randomly placed" -->
- **The calendar's view switch holds only calendar views (Month, Week), as segmented tabs: a recessed track and a sliding indicator. Both views share one Monday-first weekday header, frame and columns (Month puts the ISO week number, "W47", in the gutter where Week shows its hours); changing views morphs the current week's day columns and cross-fades the rest, and the previous posts stay drawn until the new range arrives. The Agenda is its own page, reached from the sidebar, with no view switch; its Drafts heading shares the title row and its card starts level with the first main-column card. Today keeps the current view and marks today with a short ring; the week's hours fill the frame to its bottom on any screen. From 1024px the controls stay on the title's row in both views: a week whose spelled-out title does not fit beside them ("November 30 – December 6") shortens its months ("Nov 30 – Dec 6"), and only then.**
  Why: a switch that also leads to a different page reads as if that page were a calendar view; Month and Week drawn as two separate pages read as two tools, not two zooms of one calendar.
  <!-- 2026-11-20: owner wanted switching Month and Week to feel like one interface, with Kumo's segmented tabs -->
  <!-- 2026-12-01: owner chose "Short months when wide" after the Week header dropped its controls at 1024px for a week over two months -->
  <!-- 2026-11-14: "If agenda isn't part of calendar, then it shouldn't be in the top right selection thing ... Agenda should remain only on the left sidebar ... you can move the drafts up" -->
- **A post's numbers are drawn by one component, `PostNumbers`, in `t-meta`, with a word beside every number ("1.2K views · 48 likes · 6 replies"), only the metrics its network reports. A number that is null (not reported, or not read yet) is left out, never shown as 0; a copy with no numbers draws no line. The time of the read is in `title`. Numbers appear in three places: the footer cluster of a History row (after the time, with the accounts on a phone, never on the state's line), the Analytics page, and the Accounts row (followers and the 7-day change, in the row's meta line).**
  Why: a bare "48" says nothing, and a 0 for a number a network never reports reads as a post nobody liked.
  <!-- 2026-11-15: owner: "We would have an analytics page right?" -->
- **Analytics is its own page in the sidebar (`/analytics`, the `page-list` template: the totals and top posts in the column, the accounts in the aside; one column on a phone), with a 7, 30 or 90 day period in `?days=`. It shows totals for the period, then each account's posts, numbers and followers with a small sparkline, then top posts (Most liked / Most viewed). A section with nothing to list is not drawn: no account on a network PostJr reads, no post in the range, and posts not yet read each have their own sentence, and the last one is worded from the read schedule. The networks PostJr reads no numbers from are named once, in one quiet line under the title.**
  Why: three empty causes need three different next steps; a heading over nothing reads as broken.
  <!-- 2026-11-15: owner: "We would have an analytics page right?" -->
- **Every page, phone included, starts with its title (24/30 on a phone). A secondary collection such as Drafts is a control on that row, never the first heading.**
  Why: the title says what the page is for; the phone composer opening on "Drafts 6" left people unsure what they were editing.
  <!-- 2026-11-12: round 11 reviews -->

## Color and state

- **Buttons draw their edge as a 1px ring with a soft shadow; the primary button is a sea-blue gradient with a darker ring and a 1px top highlight. Destructive buttons stay quiet (rust text on a card), and their ring turns rust on hover.**
  Why: the edge and highlight give buttons a clear, tactile boundary without adding layout size, while destructive actions stay distinct from publishing.
  <!-- 2026-11-19: owner: "take some of their styling for their buttons especially their borders ... keeping what we have but adding on their button styling" -->
- **Every button-shaped control is the one `Button` (ui/button.tsx) or takes its classes from `buttonVariants`; a different look is a variant or size there (`inline` for a link inside a sentence), never a page's own button classes. An enabled button shows the hand cursor, as Kumo's do; a disabled one keeps the arrow. A press dips a compact button to 97%; a full-width row (`w-full`) keeps its size, since 3% of a row is a visible jump.**
  Why: copies of the base drifted in focus ring, edge, size and press behaviour from screen to screen.
  <!-- 2026-11-20: owner: "only have one core button that we reuse across the code base ... if something needs a different style then it can be a variant" / cursor: "Pointer, like Kumo" -->

- **No card, row or section draws a colored bar on its left edge; a state is said by its badge, heading or tint.**
  Why: the bar added a second, louder signal beside the one the content already gives.
  <!-- 2026-11-20: owner: "remove all left aligned color bars" -->

- **Every state is a dot plus a word, drawn by `Badge`/`PostChip`, never by color alone. The one exception: a calendar card (week or month) narrower than 170px shows Scheduled, Published and Publishing as their mark alone, with the word kept for screen readers; the mark's shape is the second signal (Published a 12px check, Scheduled an open ring, Publishing a spinner on the solid pill), so no state rests on color. A card never shrinks its network logos to make room for the state. Calendar cards have no colored left edge in any state. Failed and the review states (Awaiting approval, Changes requested) always keep their word, and no state other than Failed uses rust or a hue near it. A copy removed from its network (or marked deleted) is "Deleted", a neutral muted pill like Cancelled, never "Published"; a post with mixed results says "1 deleted · 1 published". Publishing is solid (`bg-primary`, white text and dot); Scheduled is the quiet sea tint. Pills are for states only: counts, "+N", overflow and filters are text or links.**
  Why: in round 10, dropping Scheduled's word and making Publishing pale like Scheduled cut the reviewers' state-clarity score from 8.7 to 8.1; a count drawn as a pill reads as a state.
  <!-- 2026-11-12: round 10 and 11 reviews; round 12: owner chose to keep "Failed" on narrow cards; 2026-11-13: owner removed the colored left edge from calendar cards -->
  <!-- 2026-11-14: owner, break-UI audit (month cards follow the week rule: "Publis…" and "Sche…" read as errors) -->
  <!-- 2026-11-21: UI audit: a month card cut "Publishing" to "Publis…" and squeezed its logo to 9px -->

- **Secondary text (times, handles, help) is a neutral slate (`--muted-foreground` #5b5f63, at least 4.5:1 on sand, cream and the active tint), not a blue-tinted grey. Links, active controls and the Scheduled tint stay sea blue, so they stand out from metadata.**
  Why: with metadata also bluish, nothing marked what could be clicked.
  <!-- 2026-11-13: owner decision, round 20: "Secondary text moves from the blue-tinted grey to a neutral slate, so links and actions stand out in blue." -->

## Typography

- **Pages name a type role (`title`, `t-head`, `t-task`, `t-post`, `t-body`, `t-meta`, `t-control`, `t-micro`, `t-input`, `t-field`; `t-post` 14/20 500 is a post's words where `t-task` does not fit, such as calendar cards), never a raw size (`text-xs`…`text-3xl`, `text-[Npx]`, `leading-none`, `leading-[…]`). `t-micro` is only for coordinates such as hour labels. A post's words are never set in `t-meta`. No screen renders more than 7 font-size/line-height pairs.**
  Why: raw sizes produced off-scale pairs (13/18.57, 13/19.5) that make rows look slightly different screen to screen; post words at the metadata size lost their identity on calendar cards.
  <!-- 2026-11-12: rounds 8 to 11 -->
- **An account handle is never cut off with an ellipsis. In cards, rows, dialogs and lists it wraps anywhere (`overflow-wrap:anywhere`, the default of `Account`), so a long one takes more lines and never runs past its box or the screen. It gets its own line; the network and counts go on the next line, and a "·" separator wraps together with the item after it. Only the sidebar, whose rows cannot grow, passes `truncate` to `Account`: an ellipsis, and the full handle in `title`. A handle is at most 320 characters and a display name 100 (`LIMITS.handleChars`, `LIMITS.displayNameChars`); longer ones are cut when the account is saved.**
  Why: the handle is what tells two accounts apart (jordanmakes on X and jordan.makes on Threads differ by one dot); a 70-character Mastodon handle clipped at a card's edge, or crushed to one letter per line beside a badge, told nobody which account it was; the limit gives every layout a bound to test.
  <!-- 2026-11-12: rounds 9 to 11 -->
  <!-- 2026-11-14: owner, break-UI audit -->
- **A row that shows a webhook address shows its first 60 characters and an ellipsis, with the whole address in `title`; the delete dialog names it in full.**
  Why: an address can be 2,048 characters; shown whole it made a column of 35 to 60 lines beside the buttons, and people rarely compare the whole of one.
  <!-- 2026-11-14: owner, break-UI audit -->

- **The list template leaves 16px between cards; Agenda schedule and attention rows use 8px of vertical padding.**
  Why: rows and cards carried more blank space than their content needed.
  <!-- 2026-11-19: owner: "we overdo it and it looks too spacious, too big" -->

- **A short page finding sits beside the title from md up, 16px away, with the wave under the title; when the title, finding and controls do not fit, the finding wraps below the title. On a phone, the finding is below the title. The time-zone fact says "<City> time" (UTC stays "UTC") and its title carries the full zone and offset.**
  Why: a full-width facts line took a second band even when the title row had room; the zone's full name and offset are useful on hover, not as the default copy.
  <!-- 2026-11-19: owner: "put to the right side of agenda when there's enough space" -->

- **Agenda draft words use `t-post` (14/20) and clamp to two lines; they are not set page-only styles on `PostEntry`.**
  Why: most drafts occupied three lines in a narrow rail, leaving the list taller than its content needed.
  <!-- 2026-11-19: owner: "we overdo it and it looks too spacious, too big" -->

## Spacing and layout

- **Every list row uses `PostEntry`'s anatomy: the words (at most 72ch), then one footer cluster 4px under them, left-aligned at every width: the state, 12px, the accounts (`AccountSet`, or the toggle), then the time where the row shows one. Only the menu and the expand chevron sit at the right edge. When the state and the accounts do not fit one line, the account block shrinks first (logos and "+N", the handle on its own line inside the block), so the state never sits alone on a line. On a row narrower than 36rem the footer is two lines: the state and the time, then the accounts with the handle. Nothing else sits alone on a line except a failure reason or its fix. A post with mixed results shows one summary ("1 failed · 2 published"), the failed copies first and open, and the clean copies behind one "N published copies" control. The line clamp cuts text once; `excerpt()` is only for labels, aria and toasts. Words start at the same left edge whether or not the row has a thumbnail.**
  Why: wrapped desktop rows left the state under a lone chevron on phones; state and accounts at opposite edges, 800px apart, made readers scan two edges per row; ragged left edges slow scanning.
  <!-- 2026-11-12: rounds 9 to 11; 2026-11-13: "Agenda/History rows: state, accounts and time sit together under the post text, left-aligned; only the menu and the expand chevron stay at the right."; 2026-11-13: owner approved state and time first, then the accounts, on phones -->
  <!-- 2026-11-19: owner: "we overdo it and it looks too spacious, too big" -->
- **Recipient chips in the composer are the network logo and the handle at every width, never a photo.**
  Why: the compact-summary rule above; a photo with a 14px badge hides the network.
  <!-- 2026-11-13: round 19 reviews (chips differed between desktop and phone) -->
- **Text fields start at 160–220px and grow with their content (`field-sizing: content`); attached media sits 12px under the text it belongs to, inside its own card, before the message bar. A field never stretches to fill the screen.**
  Why: a full-height editor left 330px of empty space between two lines of text and their image; with "Add to thread" between them the tiles sat 54px under the text and read as a separate section.
  <!-- 2026-11-12: round 11 reviews; 2026-11-14: "Move attachments to be where the text is so it feels like it's part of the message" -->

## Interaction

- **A page's title row sticks and morphs from its full look to a compact one, tied to the scroll position, and nothing under it moves. From md the row (with its controls, and the Agenda's Drafts heading) pins at the top: over the first 28px of scrolling the wave fades out, the title shrinks to 80% and the row sinks to the pinned bar's middle, while the page's ground and a 1px hairline come in behind it. History's tabs and search and Settings' section tabs sit under it on the same ground, with the hairline under them and no second border. On a phone the top bar sticks; the page title climbs into it, scaled to the size of "PostJr" and landing on it, while "PostJr" fades along the same scroll, so there is never a second title. The page's own controls (Drafts, New group, Add account) pin under the bar on the same ground with no divider between; a page with none leaves nothing under the bar. Stopping halfway leaves it halfway and scrolling back reverses it. It is one scroll-driven animation per part on transform, scale, translate and opacity only, with the row's box fixed (position: sticky with a negative top), so no content shifts. Reduced motion, and a browser without scroll-driven animations, get the two end states (full at the top, compact once scrolled). The calendar, which scrolls inside its own frame, keeps its header as it is (`still`). A fix to the morph goes in `PageHeader` and the "sticky page head" block of styles.css (`e2e/specs/sticky-header.spec.ts` measures it).**
  Why: a header that swaps looks by fading or sliding on its own pops while the person is mid-scroll, and any change in its height moves the rows under the pointer.
  <!-- 2026-12-10: owner: "It should morph from existing look to new and not be separate animations that look jarring and layout shift" -->
- **Collapsing the sidebar to its icon rail moves nothing: every icon keeps its place (16px from the left edge, the same height), the account menu stays at the bottom, and the column clips the labels as it narrows. The toggle sits at the open column's right end, level with the PostJr mark, and under the mark in the rail; it glides between the two with the column and is always visible. The accounts fold leads with its chevron, like every row's icon. The mark's top is level with the page title's, 12px from the window's top on every page, and the composer's Save draft and Drafts start there too; beside the rail the page starts 8px from it (`--page-start`, `page-x`), not the open column's 28px. Every icon, account pictures included, is centred 24px from the left edge (`e2e/specs/sidebar-align.spec.ts` measures it).**
  Why: icons that re-centred, a header that stacked into two rows and an account menu that rose to the middle made the sidebar jump on every toggle.
  <!-- 2026-11-25: owner: "save draft and drafts ... don't line up with new post or our logo ... I like where new post is, so let's move the logo on the sidebar up to line up with the top of new post"; all page titles moved up with it -->
  <!-- 2026-11-14: "it moves the user info button up instead of leaving it at the bottom ... Check how shadcn original is ... the animation looks weird ... things pop in" -->
- **A calendar card is always opaque. A post that is done (Published, Cancelled, Deleted) reads as past by drawing in its day's own ground (`--day-ground`, set by the day cell: card or weekend colour with today's and the drop target's tint mixed in) with muted words, never by transparency or lowered opacity.**
  Why: a transparent card let the week's hour lines run through its words, and a faded card read as broken rather than finished.
  <!-- 2026-12-06: owner: "we lower their opacity, quite a bit, and it makes it so the calendar lines go through them, this looks bad" -->
- **A calendar card is outlined on hover (1px sea at 45%, a mouse only, not while a drag is on). While a post is dragged, our own copy of the card follows the pointer (the browser's drag image is blank), and Month and Week both mark the landing with a dashed card-sized outline holding the time.**
  Why: some browsers draw nothing for a drag image, and Month's thin line did not read as a place for a card; without a hover mark it was unclear which post a press would pick.
  <!-- 2026-11-14: owner video: no ghost and no landing outline in Month; hovered card not marked -->
- **Every attachment tile (media and notes) shows its Remove button at all times: a 24px disc with a close icon, 4px inside the tile's top right corner, with a hit area of 32px for a mouse and 44px for touch, labelled "Remove image 1". Remove is not repeated in the tile's tools, and it is never drawn in rust.**
  Why: Remove waited behind a tap on the tile, at the end of the alt-text and crop tools, so people could not see how to take a file off a post.
  <!-- 2026-11-14: "There should visibly be a way to delete it, not just hidden in the three dots" -->
- **Scroll bars are a soft rounded thumb (22% ink, 40% on hover) inset 3px from the edge, with no track and no arrow buttons, set once for every element in styles.css, where a mouse points. Phones keep their own overlay bars.**
  Why: the system's white track and arrows drew a strip of another app down the side of every sand and cream panel.
  <!-- 2026-11-16: "I don't like how the scroll bar looks." Chrome's thin bar still drew arrows and a square thumb. -->
  <!-- 2026-11-16: "can we have our own and not have the default? That looks horrible ... not the actual background for the bar, the white background, make it thinner" -->
- **On a phone, New post is a 44px icon button in the top bar beside Search. Nothing floats over the content.**
  Why: a floating button covers row menus and states while the list scrolls.
  <!-- 2026-11-12: "Yes, move it to the top bar"; why confirmed by the owner -->
- **The composer never fills in a send time, and a keystroke never publishes. With no time chosen the send control shows Post now and the quick times (In 1 hour, Tomorrow 9:00, Next Monday 9:00, Pick a time…); a quick time sets the time and sends nothing. With a time chosen the control is one split button, "Schedule · Tomorrow 9:00" with the zone, and the time is shown nowhere else.**
  Why: a default time publishes at a moment the person never chose; a time shown in a pill and again in the button wrapped the footer and read as two settings.
  <!-- 2026-11-12: owner decision; why confirmed by the owner -->
  <!-- 2026-11-15: "We schedule the time on the left button, and then the right button repeats the same thing. Why not just make it one button?" / "a quick option to post it now" and "the preset times ... as easily accessible as post now" / "Choosing a time and the schedule button should be one, not two separate interactions or buttons." -->
- **When a network refuses the content, the fix leads ("Fix image", "Fix video", "Edit post") and Retry comes second or goes in the menu. The reason is shown in full. Identical failures do not each get a solid primary button.**
  Why: sending the same image again fails the same way; several solid buttons leave the eye nowhere to land.
  <!-- 2026-11-12: rounds 8 to 11 -->
- **Retry cancels the failed copy it replaces, keeps its reason, and shows it as Cancelled in History. When the failed row leaves Needs attention or the Calendar, it leaves with a short fade, never a snap.**
  Why: a retry creates a new copy; once it exists, the earlier failure is no longer an action for the owner.
  <!-- 2026-11-20: owner: "When we retry a failed post ... remove on retry, but keep the flow visually smooth. Not a snap or flash." -->
- **A client's review decision is one form: name, a comment (required for Request changes, optional for Approve), then the two buttons. The comment thread sits above it.**
  Why: a decision form and a separate comment box left reviewers unsure whether "Request changes" sent their comment.
  <!-- 2026-11-12: owner decision after round 12 reviews (Opus run 2) -->
- **A fold or overflow says what it hides, failures first, then posts publishing or awaiting approval ("Earlier this week · 1 failed", "+2 · 1 failed", "+1 more · 1 publishing"), and looks clickable. When a calendar stack folds, the card it draws is its most urgent post.**
  Why: a failure behind a 6px dot or a generic "2 days" is missed; in round 20 the post being published right now was hidden behind "+1 more".
  <!-- 2026-11-12: round 11 reviews; 2026-11-13: final fixes after round 20 reviews (Opus, Sol) -->

## Copy

- **A post with no words (empty or only spaces) reads "No text" in every row and card (`ExpandableText`). A dialog that acts on a post names it by its first words, about 60 characters ("Delete this post?" over `postName`).**
  Why: eight similar drafts cannot be told apart by "Delete this post?"; an empty title line looked like a bug.
  <!-- 2026-11-14: owner, break-UI audit -->
- **A scheduled post that would return to Drafts reads "Move to drafts" in every menu, dialog ("Move 2 copies to drafts?") and toast, and is not drawn in rust: its text and media stay. "Cancel" stays where nothing becomes a draft: an occurrence of a repeating post, or one time of a post that still has another time scheduled or a copy already sent (the server says which, `returnsToDrafts`). A copy of a TikTok or YouTube account that goes out as a draft (TikTok inbox, private YouTube) reads "Scheduled · as draft" before its time, then "Sent as draft" or "Private on YouTube", never "Published". Its menu has "Send to TikTok as a draft" / "Upload to YouTube as private" and, once set, the way back ("Publish on TikTok instead"); a disabled entry says why under its label.**
  Why: "Cancel" reads like delete, and a person asking to take a post out of the schedule wants it kept; a draft the person still has to finish is not published.
  <!-- 2026-11-16: owner: "any scheduled post that's in the future should be able to be turned back into a draft" -->
- **A side panel with nothing to list is not drawn: "Copies by account" is absent until there is a copy. The command palette says "No matches" only once the search for what is typed has answered, and a URL typed in full finds the posts whose text holds it.**
  Why: a heading over nothing reads as broken; the palette ranked the previous search's posts against the new text and flashed "No matches" before the server answered.
  <!-- 2026-11-14: owner, break-UI audit -->
- **A Connect button in "Add an account" reads "Connect"; its row's logo and name say which network, and its accessible name stays "Connect X". On a row too narrow for the name and the button, the button drops under the name (right-aligned) and the name is never cut or broken.**
  Why: the row already shows the network twice, as its logo and its name; a third time on the button was noise. A label cut to "Blu…" or "Lin…" said nothing either.
  <!-- 2026-11-14: owner, break-UI audit -->
  <!-- 2026-11-19: owner: "we should just say connect for all of them ... That's already known because the user is on that row" -->

- **Labels say what happens in plain words: "X limit · 150 left", not "Tightest". The app never shows what a post costs PostJr on a network's API; that cost is PostJr's to keep low, not the person's to weigh. An ellipsis marks only a button that opens a step asking for more. A control appears only where it can act: "Shorten links" shows once the text holds a link.**
  Why: shorthand reads as noise to someone who did not build the feature.
  <!-- 2026-11-12: rounds 10 and 11 -->

## How we check UI

- **For a visual audit, check screenshots at 1440 and 390 (`HILL_LABEL=<label> bun run --cwd e2e audit specs/hill-climb.spec.ts`) and look for overlapping elements as well as the measured checks.**
  Why: the round-10 row overlap passed every measured check and shipped.
  <!-- 2026-11-12: round 10 -->
