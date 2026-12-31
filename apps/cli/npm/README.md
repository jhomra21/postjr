# postjr

The [PostJr](https://postjr.com) API from a terminal. Draft, schedule and follow social posts across your connected accounts, from a shell script, a cron job or an AI agent.

Every command prints JSON on stdout. A failure prints a JSON problem on stderr and exits 1, so scripts can tell.

## Install

Needs Node 20 or newer.

```sh
npm install -g postjr
```

Or run it without installing:

```sh
npx postjr --help
```

## Sign in

Make an API key in PostJr under Settings, Developer access (https://app.postjr.com). Then:

```sh
postjr login
```

The key is read from a prompt (nothing is echoed) or from stdin, checked against the API, and saved with mode 0600 in `~/.config/j-post/config.json` (`%APPDATA%\j-post\config.json` on Windows). It is never taken as a flag, because process lists show flags.

```sh
echo "$KEY" | postjr login
```

For CI and agents, skip the file and set `POSTJR_API_KEY` in the environment. To use another PostJr instance, run `postjr login --url https://your-instance.example.com`, or set `POSTJR_URL` along with the key. A saved key is only sent to the instance it was saved with.

## Commands

Run `postjr --help`, or `--help` on any command, for every flag.

| Command | What it does | Example |
| --- | --- | --- |
| `whoami` | The user and workspace of the key | `postjr whoami` |
| `status` | What the instance offers | `postjr status` |
| `channels` | Connected accounts: `list`, `check`, `connect`, `reconnect`, `remove` | `postjr channels list` |
| `media` | Upload and read images and videos | `postjr media upload ./photo.jpg` |
| `posts` | Drafts and scheduled posts: `create`, `list`, `get`, `update`, `schedule`, `cancel`, `delete` | `postjr posts create "Hello" --channel <id> --at 2026-12-01T09:00:00Z` |
| `publications` | Each post's copy on each account: `list`, `get`, `wait`, `resolve` | `postjr publications list --state failed` |
| `analytics` | Stored numbers for published posts | `postjr analytics` |
| `series` | Repeating posts: `list`, `cancel` | `postjr series list` |
| `review` | Client review links, comments and approval | `postjr review link <post-id>` |
| `groups`, `feeds`, `webhooks`, `billing`, `support` | Account sets, RSS feeds, webhooks, the plan, and messages to support | `postjr groups --help` |

A post with no `--channel` is saved as a draft. With `--channel` (repeat it for several accounts) and no `--at`, it publishes now.

```sh
# Save a draft
postjr posts create "Launch notes"

# Schedule it on two accounts
postjr posts schedule <post-id> --channel <channel-id> --channel <other-id> --at 2026-12-01T09:00:00Z

# Wait for the result
postjr publications wait <publication-id>
```

The publication id stays the same when you edit or reschedule a waiting post. A copy that was already tried or failed is replaced by one with a new id.

## More

- CLI guide: https://postjr.com/cli
- HTTP API: https://postjr.com/api
- Agents and MCP: https://postjr.com/agents
