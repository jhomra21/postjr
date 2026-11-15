---
name: schedule-posts
description: Use when the user asks to write, schedule, edit, cancel or review social media posts in PostJr.
---

# Schedule posts with PostJr

Follow these steps for any post.

1. Call `list_channels` first. Use only the accounts it returns, and name them back to the person before you write.
2. Write the post. If the person gave you the text, keep their words.
3. Call `check_post` before you save or schedule. It checks the post against each network's limits. Fix what it reports, or ask the person when the fix changes the meaning.
4. Ask for a time if the person gave none. Say the time zone in your question and in your reply ("Tomorrow 9:00, Europe/Madrid"). Never pick a time yourself.
5. Save as a draft unless the person clearly said to schedule or publish. Never publish or schedule a post without their say-so. A published post cannot always be taken back.
6. After scheduling, read the post back: its text, accounts and time with zone.

To cancel or delete, say which posts you will touch and wait for a yes. Deleting a post from a network can fail where the network does not allow it, so report what happened to each copy.
