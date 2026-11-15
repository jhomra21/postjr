# PostJr plugin for Claude Code

Adds PostJr's MCP server (`https://app.postjr.com/mcp`) and a skill that checks a post before it is scheduled.

## Install

```
/plugin marketplace add jhomra21/postjr-plugins
/plugin install postjr@postjr
```

Then run `/mcp`, choose **postjr** and sign in. You need a PostJr account.

## Layout

This folder is the whole marketplace repository. Push its contents as the root of `jhomra21/postjr-plugins`, so `.claude-plugin/marketplace.json` sits at the repository root.

## Check it

```
claude plugin validate plugins/claude
claude plugin validate plugins/claude/plugins/postjr
```

To try it on this machine before pushing:

```
claude plugin marketplace add ./plugins/claude
claude plugin install postjr@postjr
claude plugin uninstall postjr@postjr
claude plugin marketplace remove postjr
```

## Release

Raise `version` in `plugins/postjr/.claude-plugin/plugin.json` for every change. Claude Code does not update an installed plugin until the version changes.
