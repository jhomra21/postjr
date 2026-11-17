# Launch decisions (owner, 2026-11-13)

- Pricing: paid only. Three plans since 2026-11-16 (it was one $29 plan): Starter $29 a month for 6 connected accounts, Pro $49 for 30, Agency $99 for 100, each also yearly; see `docs/billing.md`. A 7-day free trial on any plan, card required at the start (a $1 hold checks it and is released at once), charged on day 7, once per workspace and per card, with limits during the trial (`docs/billing.md`) (same as Postiz: https://docs.postiz.com/cloud/trial).
- Payments: Stripe (owner has an account; keys given when asked). Checkout for sign-up and trial, the Stripe customer portal for card changes and cancelling.
- Networks at launch: Bluesky, Mastodon, X and TikTok are validated live. Instagram, Threads and Facebook wait on Meta app review and show as "coming soon".
- Email: no Resend. Buy the domain (postjr.com), route inbound mail with Cloudflare Email Routing to a Gmail account, and send password resets, verification and support mail from that Gmail account as the domain address (Gmail "Send mail as", SMTP with an app password). The Worker sends through Gmail SMTP over a TCP socket. To check before relying on it: SPF must include _spf.google.com, DMARC alignment (Gmail signs DKIM as gmail.com), and Gmail's daily sending limit.
- First launch feature to build: billing and plan limits.
