# MCP Registry listing

`server.json` lists PostJr's hosted MCP server in the [official MCP Registry](https://registry.modelcontextprotocol.io). It has no `packages`: PostJr runs the server, so the entry only points at `https://app.postjr.com/mcp`.

The name `com.postjr/postjr` is allowed only for someone who proves they control `postjr.com`.

## Check it

```powershell
# Windows: download mcp-publisher into a temp folder, not the repo
curl.exe -sL -o $env:TEMP\p.tgz https://github.com/modelcontextprotocol/registry/releases/latest/download/mcp-publisher_windows_amd64.tar.gz
tar xf $env:TEMP\p.tgz -C $env:TEMP mcp-publisher.exe
& $env:TEMP\mcp-publisher.exe validate mcp/server.json
```

## Publish (owner only)

1. Make a key and a TXT record at the **apex** of `postjr.com` (not under a selector). Steps: [Authentication](https://github.com/modelcontextprotocol/registry/blob/main/docs/modelcontextprotocol-io/authentication.mdx#dns-authentication).

   ```bash
   openssl genpkey -algorithm Ed25519 -out key.pem
   PUBLIC_KEY="$(openssl pkey -in key.pem -pubout -outform DER | tail -c 32 | base64)"
   echo "postjr.com. IN TXT \"v=MCPv1; k=ed25519; p=${PUBLIC_KEY}\""
   ```

   Keep `key.pem` out of the repo.
2. After the record propagates, log in and publish from this folder:

   ```bash
   MCP_PRIVATE_KEY="$(openssl pkey -in key.pem -noout -text | sed -n '/priv:/,/pub:/p' | sed '1d;$d' | tr -d ' :\n')" \
     mcp-publisher login dns --domain postjr.com
   mcp-publisher publish mcp/server.json
   ```

   Instead of DNS, the registry also accepts the same record served at `https://postjr.com/.well-known/mcp-registry-auth` (`mcp-publisher login http`).
3. Check it: `curl "https://registry.modelcontextprotocol.io/v0.1/servers?search=com.postjr/postjr"`.

To publish a change, raise `version` first. The registry refuses a version it already has.
