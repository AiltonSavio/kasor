# The Pack recipient alarm

Ana pays $25 for a Pack. The order that Kasor's server places with the Vault can name another wallet to receive the Card,
and nothing Ana signs shows it. This alarm tells the operator on Telegram when that happens. It prevents nothing: it is
how the operator learns within minutes, and stops sales before the next Pack.

**How it finds a Pack without the server.** The Vault writes the seller's prefix and the Pack's id into the memo of the
payment (`<prefix>-<id>:open`) and of the delivery (`<prefix>-<id>:send:…`). Each minute the alarm reads the new
transactions of the Vault's wallet and of its USDC account, and takes the ones with Kasor's prefix: `yu07w` on mainnet,
set by our partner key. Devnet Packs made without a key share `cc` with other sellers.

**Who should get the Card.** Whoever's USDC paid the Vault. For a wallet that is the buyer; for a Mystery Pack Room or a
Pack Battle it is the slot's address, for a Pack Split the split's. No list of exceptions is kept.

| It sends | When |
|---|---|
| ALARM | the Card's first owner paid nothing for the Pack |
| more than one payer | two wallets paid under one Pack's memo: look at who got the Card |
| could not read | the delivery has a shape it does not know |
| no payment found | a Card was sent and no payment for its Pack was seen within 15 minutes |
| no Card sent | three hours after the payment; the Vault refunds such a Pack |
| cannot read the chain | nothing was read to the end for 15 minutes, a killed run included, and once more when it can again |
| a daily note | every day, with the Packs that reached their buyers and those that did not yet. **No note means the machine or the bot is dead** |

It takes a reading only when the RPC's answer reaches back to the last signature it knew, so a gap in the history is told as
"cannot read", not passed over. If its record file is lost it says so by announcing itself again.

It checks where a Card goes, and nothing else a wallet was made to sign.

## Install

On a machine that holds no Kasor server and that no Kasor server can log in to, with a Telegram bot of its own: whoever
holds a bot's token can delete that bot's messages, and the servers hold the token of the other alerts' bot.

1. Copy `pack_recipients.py` to `~/kasor-pack-watch/` and the two units to `~/.config/systemd/user/`.
2. Put the bot's token and the chat's id in `~/.config/kasor-pack-watch/telegram.token` and `telegram.chat`, mode 600.
3. `systemctl --user enable --now kasor-pack-watch@mainnet.timer`. The first run announces itself, and the next one starts
   from four hours before.

The public RPC is enough. `RPC_URL` names another. Tests: `python3 -B scripts/watch/test_pack_recipients.py`.
