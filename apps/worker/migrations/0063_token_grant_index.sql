-- Settings shows each connected agent's last use, its newest token. With the grant and the date in the index that is one
-- lookup; before, it read every token the grant ever had. The names stay, since the running Worker names these indexes.
DROP INDEX "oauthAccessToken_clientId_idx";
CREATE INDEX "oauthAccessToken_clientId_idx" ON "oauthAccessToken" ("clientId", "userId", "referenceId", "createdAt");
DROP INDEX "oauthRefreshToken_clientId_idx";
CREATE INDEX "oauthRefreshToken_clientId_idx" ON "oauthRefreshToken" ("clientId", "userId", "referenceId", "createdAt");
