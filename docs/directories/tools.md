# PostJr MCP tools and their hints

The 53 tools of `https://app.postjr.com/mcp`, as `tools/list` returns them. None makes an image: the server leaves out image generation on purpose, because Anthropic's connector review rejects it. Both directories read these hints. The agents e2e spec (`e2e/specs/agents.spec.ts`) fails if a tool lacks a title or any hint, checks that reads are not destructive, and checks that publish, delete and webhook tools say what they reach.

- **Read-only**: changes nothing in PostJr or on a network.
- **Destructive**: deletes, cancels or overwrites, or sends something that cannot be taken back. Scheduling or publishing a post is marked destructive because a published post cannot always be recalled. ChatGPT's guidelines say that undo-ability does not justify `false`.
- **Idempotent**: the same call again changes nothing more.
- **Open-world**: reaches a social network, a feed, a webhook address or a link outside PostJr.

| Tool | Title | Read-only | Destructive | Idempotent | Open-world |
| --- | --- | --- | --- | --- | --- |
| `get_billing` | Get plan and billing status | yes | no | yes | no |
| `whoami` | Show who this key acts for | yes | no | yes | no |
| `contact_support` | Contact PostJr support | no | no | no | no |
| `list_channels` | List connected accounts | yes | no | yes | no |
| `disconnect_channel` | Disconnect an account | no | yes | yes | no |
| `check_channel` | Check an account's connection | yes | no | yes | yes |
| `get_tiktok_options` | Get TikTok posting options | yes | no | yes | yes |
| `list_pinterest_boards` | List Pinterest boards | yes | no | yes | yes |
| `list_groups` | List account groups | yes | no | yes | no |
| `create_group` | Create an account group | no | no | no | no |
| `update_group` | Update an account group | no | yes | yes | no |
| `delete_group` | Delete an account group | no | yes | yes | no |
| `list_feeds` | List followed feeds | yes | no | yes | no |
| `add_feed` | Follow an RSS or Atom feed | no | no | yes | yes |
| `preview_feed` | Preview a feed | yes | no | yes | yes |
| `update_feed` | Update a followed feed | no | yes | yes | no |
| `check_feed` | Check a feed for new items | no | no | no | yes |
| `remove_feed` | Stop following a feed | no | yes | yes | no |
| `list_webhooks` | List webhook endpoints | yes | no | yes | no |
| `create_webhook` | Create a webhook endpoint | no | no | no | yes |
| `test_webhook` | Send a test webhook | no | no | no | yes |
| `delete_webhook` | Delete a webhook endpoint | no | yes | yes | no |
| `get_media` | Get an uploaded file | yes | no | yes | no |
| `describe_media` | Suggest alt text for an image | yes | no | yes | no |
| `create_media_upload` | Get a link to upload a file to | no | no | no | no |
| `upload_media_from_urls` | Upload several files from links | no | no | no | yes |
| `upload_media_from_url` | Upload media from a link | no | no | no | yes |
| `list_posts` | List posts | yes | no | yes | no |
| `get_post` | Get a post | yes | no | yes | no |
| `create_post` | Create a post, optionally schedule or publish it | no | yes | no | yes |
| `check_post` | Check a post against each network's limits | yes | no | yes | no |
| `create_posts` | Create several posts | no | yes | no | yes |
| `update_post` | Edit a post | no | yes | yes | yes |
| `patch_post` | Change some fields of a post | no | yes | no | yes |
| `schedule_post` | Schedule or publish a post | no | yes | no | yes |
| `cancel_post` | Move a scheduled post to drafts | no | yes | yes | no |
| `create_review_link` | Create a client review link | no | no | no | yes |
| `set_review_requirement` | Turn the approval hold on or off | no | yes | yes | yes |
| `revoke_review_link` | Revoke a client review link | no | yes | yes | no |
| `list_review` | Get a post's review | yes | no | yes | no |
| `resolve_comment` | Resolve or reopen a review comment | no | no | yes | no |
| `list_series` | List repeating posts | yes | no | yes | no |
| `cancel_series` | End a repeating post | no | yes | yes | no |
| `delete_posts` | Delete posts | no | yes | yes | yes |
| `list_publications` | List publications | yes | no | yes | no |
| `get_publication` | Get a publication | yes | no | yes | no |
| `wait_for_publications` | Wait for publications to finish | yes | no | yes | no |
| `resolve_publication` | Resolve an unconfirmed publication | no | yes | no | yes |
| `delete_publication` | Delete a published copy from its network | no | yes | yes | yes |
| `refresh_publication_metrics` | Read a post's numbers now | no | no | yes | yes |
| `get_analytics` | Get analytics | yes | no | yes | no |
| `mark_publication_deleted` | Mark a TikTok copy as deleted | no | no | yes | no |
| `delete_from_networks` | Delete posts from their networks | no | yes | yes | yes |
