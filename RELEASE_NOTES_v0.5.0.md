Portal Terminal v0.5.0 — MCP, skills, and diff preview.

## Features
- MCP support: connect stdio or remote-HTTP Model Context Protocol servers in Settings; their tools join the agent under your access mode (Ask approves every call, Approve-for-me asks, Full-Access never asks).
- MCP library: one-click install for popular servers — Filesystem, Git, Memory, Sequential Thinking, Fetch, Time, GitHub, Playwright, Chrome DevTools, Context7, Exa, Tavily, Brave Search, Supabase, Linear, Sentry, Stripe, Cloudflare. Prompts only for a required key or folder, stored masked.
- Skills + skills library: instruction packs the agent follows when a request matches, or via /name. One-click install from Anthropic, Superpowers, Vercel, and Matt Pocock collections; custom skills too.
- Agent diff preview: every agent file write/edit leaves a diff card in chat with Keep / Revert file, in every access mode.

## Hotfixes
- Safety filter: echo reboot | /usr/bin/env bash and echo reboot | su -c sh are now blocked; echo reboot | sh -n (syntax check) is allowed. The filter now runs in Approve-for-me mode.
- Newly opened tabs save immediately, so closing the window right away keeps the tab.
- Terminal flood: faster handling of ANSI-colored output bursts.
