# 0023. Community channels post Pulls with a link and hold no wallet

Date: 2026-12-17

## Context

Communities talk in Telegram and Discord. We want each Pull (ADR 0022) posted in the community's own group with a
button that leads to that Pack, and we want to know which rips came from there.

Platform rules, read 2026-12-17: Telegram's blockchain rules bind Mini Apps and their bots and exempt "Regular
Telegram bots that do not have a Mini App component"; its Stars rule covers digital goods sold "inside Telegram apps"
and its developer terms let it restrict or close a bot. Discord's developer policy bars illegal gambling and says "Do
not target users with advertisements or marketing"; its paid-feature rule covers features the app itself sells.

Dan is an admin of WIF's Telegram group. He adds the bot and types its link command with WIF's mint. The bot answers
with a button. Ben, who owns WIF's page, taps it, sees "Link WIF's page to the group WIF Army?", and signs once. Ana
rips; the bot posts her Pull with "Rip a $25 Pack"; Carla taps it and pays from her own wallet on kasor.app.

## Decision

**The bot is a notice board.** It posts Pulls and answers its own commands. It holds no wallet and no signing key,
builds no transaction, takes no payment, sends no direct message, and never gains a Mini App, a `web_app` button or a
platform payment. It does hold its platform credentials. Its only button is a plain https link to kasor.app. Every
purchase is the site's own checkout, so a buyer's protections (ADR 0002, 0015, 0017) are unchanged; if a platform
closes the bot, nothing about buying changes.

**One module, an adapter per platform.** Three calls: link a channel to a community, post a Pull, unlink. Platform
differences stay inside the adapters.

**Linking starts in the channel and ends with the owner's signature on that exact channel.**

1. An admin of the channel runs the link command there, naming the token's mint. The adapter accepts it only from an
   identifiable person who is an admin right now. Telegram: an original message in a group or supergroup, not
   forwarded, not edited, not from a bot, an anonymous admin or a channel, whose sender id is in the group's
   administrator list at that moment; a failed lookup refuses. Discord: a signed interaction in a server text channel
   (no threads) whose member permissions include managing the server, and where the app can itself view, send and
   attach in that channel.
2. The server stores a pending request: platform, bot identity, network, channel id and name, the admin, the mint.
   It lasts ten minutes. A channel has at most one pending request (a new one replaces it) and an admin a few per
   hour. A channel that is already linked is refused until an admin unlinks it. The bot answers with a link to Your
   communities carrying the request's id.
3. The page's owner opens it and is shown the channel as the platform describes it now: its name, its public handle
   or invite where it has one, its member count and its id. Names can be copied, so the screen says to check the bot's
   message in the group itself. The owner signs a Wallet proof whose message covers the request id, the page and the
   channel id. The server then checks, at that moment: the signer is the page's recorded owner and passes the rule
   that lets a wallet manage the page (ADR 0021, a fresh read, not the cached one used for fees); the page is still
   published at that revision; the request is still pending; the channel's name has not changed since it was shown;
   and the admin who asked is still an admin. Then it writes the link in one transaction and the bot confirms in the
   channel.

The request id is visible in the channel and is useless without the owner's signature for that mint; it can be used
once, and only a successful link consumes it. Nothing is linked to a destination the owner did not see.

A channel links to one community at a time; a page links at most five channels.

**A link has a generation.** Every link row has its own id. Unlinking retires it and cancels its queued posts in the
same transaction; a new link of the same channel is a new id. Unlinking happens: by the owner from Your communities
(Wallet proof), by an admin's command in the channel, when the platform says the bot was removed or can no longer
post there, when the page is unpublished or taken over, and when a periodic fresh check finds the linking owner no
longer controls the token (posting is suspended while that check cannot be made). A Telegram group that becomes a
supergroup is followed only as a conditional move of that one link to an unlinked destination; anything else
suspends the link until an admin links again. Channel ids are stored whole (they exceed 32 bits). After the social
file is restored from a backup, posting stays off until the operator turns it on: links are checked against the
platform first, the bot says in each channel which token it is linked to, and an unlink made in the lost minutes has
to be made again.

**Posting.** Judging writes any notice due in the same transaction (ADR 0022). A dispatcher lane reads events
past a stored cursor and writes outbox rows, unique on event and link, for links that were active when the Pull was
judged and still are. Before each send it checks again that the link is active. Limits: one post a second and twelve
a minute per channel; a global ceiling under each platform's, honouring the retry delay a platform returns; at most
fifty rows waiting per channel, beyond which the oldest are folded into one "N more pulls" post. Retries, summaries
and command replies count against the limits. A failed post is retried with backoff for an hour, then dropped and
logged. A Pull delivered within ten minutes before the first start that found it unjudged gets a notice, including
one delivered exactly ten minutes before. Older Pulls get none. The lane does bounded work per turn and shares
no queue or lock with the purchase lanes. With the bot switched off or a platform down, purchases, deliveries
and sales carry on.

After the Pulls file is restored, posting stays off until catch-up finishes. The dispatcher discards sends
whose outcome is unknown and advances its cursor past the catch-up events in one write before posting resumes.
Posts in that window may be missed. They are never repeated.

**What a post says.** The Pull's picture as Kasor's own rendered image (which draws the Card's picture only through
the app's existing checked image path; without it the post is text), one line built from the Pull, and one button.
Every piece of text that came from outside (Card name, token ticker, channel name) is cut to a length, stripped of
control characters, links and mention syntax, and sent with no markup mode; Discord posts disable all mentions. The
token is named by its ticker only when the ticker is letters and digits, at most twelve; the button's address is
always the token's mint on kasor.app, never anything an owner typed. No title, intro or link from a page is posted.

**The button.** "Rip a $25 Pack" with that Pack's price, only while that exact Pack is on sale on that page when the
post is sent; otherwise "See WIF's Packs". It opens the Wallet link, which lands on that Pack's own screen. The link carries the price the post showed. If the
Pack has since left the page, or its price is no longer that one, the buyer is told so and nothing is chosen for
them: an old button never selects a different Pack or price. The Wallet link only navigates and opens no session, so
opening it twice buys nothing; the token page shows a wallet its paid, unopened Pack before another Rip. On Discord
the button is a neutral "View pull" until Ailton decides otherwise (the policy line above).

**The owner's choice.** Every Pull (default; Ailton, 2026-12-17), or only Firsts and Pulls at or above a USDC value.

**Incoming calls** arrive on dedicated addresses per network and platform at the Worker, outside the visitor country
rules, and reach the origin over the Worker's authenticated origin binding. Telegram calls must carry the secret set
at registration; Discord calls must pass Ed25519 verification of the timestamp and raw body, be fresh, and name our
application. Checks are constant-time and happen before parsing. Each accepted call is written to an inbox keyed by
platform, bot and update id in the same transaction as its effect, so a repeat does nothing. Discord is answered
within its three seconds, after the inbox row is written, and slower work is done from that row, so a restart loses
no command.

**Credentials.** Bot tokens are origin secrets. All outward calls go through one transport that returns structured
errors only: no URL (Telegram's carries the token), header, body or exception text reaches a log. A test with a fake
token proves it for failures and timeouts.

**Networks.** One bot per network; the origin refuses to start a bot whose identity is not the one configured for its
network. Beta's bot links only channels on an operator-kept list of test channels, builds links only to
beta.kasor.app, and marks its posts as test. A setting per network and platform turns a bot off.

**Entrance.** An outside link carries `entrance` (`share`, `telegram`, `discord`), separate from the existing
`source` (`page`, `button`), which keeps its meaning. The token page keeps it through its own navigation and the
browser sends it when the session opens. The server writes it to the social file after it has answered the browser, keyed by
the session, at most once; a slow or failed write changes nothing for the buyer. The checkout Record file is not touched. It is a marketing
figure a browser can claim freely: it never changes a price, a fee, a destination or who is owed anything.

## What must be true for this to hold

- Telegram keeps exempting regular bots and treats a link to an outside shop as outside its Stars rule. Not stated
  either way; if Telegram disagrees it can restrict or close the bot. Buyers lose nothing; the community loses its
  posts.
- Discord accepts pull notices a community asked for as part of the app's function.
- The platform's statement of who is an admin can be trusted at the moment of linking.

## Consequences

- A link needs an admin acting in the channel and the page's owner signing for that channel by name.
- Posts queued for a channel die with its link; a new link never inherits them.
- A paid Pack that cannot be opened is still possible, as on the site, and is refunded by the vault's own rule
  (ADR 0002) with the limits the Terms already state; the bot adds no payment path and offers a Pack only while it
  is on sale.
- A channel's admin chooses which token it links to. An admin who picks the wrong token harms only their own group.
- Past 100 Discord servers the app needs Discord's verification of the developer.
