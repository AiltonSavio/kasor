# Glossary

One term per thing.

| Term | Meaning |
|---|---|
| Vault | Collector Crypt, as a Player reads it: the company that sells the Packs, holds the Cards' records and pays the buyback. Every screen, the Terms and the Risks name it by this role and never by its name until it agrees in writing; the checkout window still calls it the pack seller. |
| Card | A Collector Crypt asset (Metaplex Core) that its gacha sent out. |
| Pack | One pull from a Collector Crypt gacha machine, bought at a fixed price. It yields one Card. |
| Pouch | The foil art a Pack wears. Its picture shows the Pack type and its colour shows the price. The disc holds a logo or seal, with the name above and the Pack type and price below. |
| Pack Fee | Our share of a Pack's price on a machine we adopted from Collector Crypt. It comes out of the Pack's expected card value. |
| Own machine | A machine we adopted from one of Collector Crypt's builder machines (`bf_poke25`): our own code (`yu07w_vortex_25`), the same Cards and price, our Pack Fee inside the price. Mainnet sells only these; each wears the app's name and art for its type and price. |
| Record file | A SQLite file that keeps one kind of server record for one network. Its schema version tells the server which migrations to run. |
| Reveal | The screen right after a pack is opened, where the Player chooses what to do with the Card. |
| App | Another site registered by hand to offer Packs at its deposit: an id, a name, its return addresses, its colours, its Packs and the hash of its server key. Its deposit is the App's own, not Kasor's Deposit: the window's "Sell and deposit" button names it, and the code says `credit` for what an App adds to its account. |
| Deposit token | The token an App takes deposits in, when not USDC: one mint named at registration. Sell and deposit returns the token amount to the App. Devnet rehearses this swap at CoinGecko's price. |
| Destination token | The Solana token a Player wants to end up with when they open a Pack for it, named by its mint, never its ticker. An automatic mint page offers USDC and the Destination token where supported. Payment never changes the destination, and nothing about the token stops a Rip: a Pack is paid in USDC. Whether a Card's sale can be swapped into it is asked at that sale, for that sale's size. |
| App share | Half of Kasor's Pack Fee on a Pack paid through an App's checkout, owed in two parts as Kasor is paid: half of it for the rip, half once the Card is sold. Recorded with the rip, also on a Pack that carries no Pack Fee yet, and paid to the App by hand. |
| Owner share | The same share, owed to the owner of the published token page a Pack was opened from: the page's owner when the Pack was reserved. Nothing is owed for a Pack the owner bought themselves. |
| Payout | A transaction, signed by Kasor's operator in their own wallet and carrying the memo `kasor:payout`, that pays partners what the record still owes them. The server records what each wallet received from its own read of the chain. |
| Operator board | Kasor's private page for sales, token pages and Payouts, run on the operator's own machine. It checks the record against the chain before it builds a Payout and holds no key. |
| Controller | The address the chain names as running a token: its metadata update authority, its pump.fun creator (the PumpSwap pool's coin creator once the coin has graduated) or the admin of its pump.fun fee sharing. A token page's owner is its controller's wallet, or the wallet a Squads multisig controller names on chain. A token with no controller still has a page; nobody owns it. Not the Claim account. |
| Wallet proof | A wallet’s signature on a Kasor challenge for one action. The challenge expires after two minutes and works once, even if the action is refused. It lets a creator manage a page or a Player recover a public Checkout session. |
| Checkout session | One Player's Pack bought through Kasor's checkout: opened, paid, revealed, then sold, kept or abandoned. It ends sold only on a sale the server read from the chain; a public session that ended kept still ends sold when its Card is sold later. An App's session is opened and read with the App's key; a public session has no App: the Player opens it for her own wallet and destination, and holds its secret. |
| Issued transaction | A transaction Kasor builds for a Player to sign. Kasor checks the signed message against the one it issued, stores the signed bytes before sending them and counts the transaction only once the finalized chain proves what landed. |
| Destination | The token a public checkout session swaps the sale's USDC into, fixed at opening; none means the Player keeps USDC. The swap is issued by Kasor, signed by her wallet and sent by the server, and counts only once the finalized chain shows it. |
| Buyback Window | The time after the gacha sent a Card during which Collector Crypt buys it back: 72 hours on mainnet, 30 days on devnet. Collector Crypt reports its end as `buybackExpiresAt`. |
| Buyback Price | The USDC Collector Crypt pays for a Card, a set share of its insured value. |
| Buyback Allowance | What Collector Crypt's buyback can still pay out of its USDC account: the allowance that account gives the buyback's policy. A Card whose Buyback Price is above it cannot be sold now, so Sell is paused for it. Not the Treasury, which is ours. |
| Quote | Collector Crypt's signed offer to buy one Card from one named seller at one price. It lives 600 seconds. |
| Player | The person who deposits a Card. |
| Custody | The program-owned address that holds one deposited Card and receives its sale money. One per Card. |
| Pool | The USDC the program lends. All of it is ours; there are no outside lenders. |
| Loan | The record for one deposited Card: who owns it, what was drawn, and the exit terms. |
| Deposit | Move a Card into Custody. Nothing is owed yet. On screen, a deposited Card with nothing drawn reads as held ("Your Card is held"), and the word Custody is not shown; the program, the SDK and the code keep `deposit` and `deposited`. |
| Draw | Borrow USDC from the Pool against a deposited Card. Once per Loan. On screen, and in everything a Player reads, it is called Borrow; the program, the SDK and the code keep `draw` as the instruction's name. |
| Draw plan | What a Draw settles on before any money moves: its fee and its Deadline, or the reason it is refused. |
| Borrow session | One Player's run from the Deposit, through the Quote, the Attestor and the Draw, to the Position it funds. It can be left and continued. |
| Reclaim | Pay back what is owed, if anything, and get the Card back. On screen, and in everything a Player reads, it is called Repay; the program, the SDK and the code keep `reclaim` as the instruction's name. |
| Sell for the token | The gold action on a Card bought from a token's Packs: one tap sells the Card through its checkout, then Kasor quotes the swap of the whole sale into the Destination and the wallet is asked to approve it. It is offered only where the token has a price and a live route; a quote that pays more than 5% under the amount the button showed waits for her to read it. A refused or expired swap leaves the USDC. On devnet the sale pays USDC and the checkout records a rehearsed swap at CoinGecko's price. The sold screen and Sold history show the same token receipt as on mainnet. |
| Settle | Sell the Card to Collector Crypt, repay the Pool and pay the Player the rest: to the Player's wallet when the Player settles, to the Player's Claim account when anyone else does. |
| Claim account | A USDC account the program holds for one Player, at one fixed address. A Settle by someone else pays the Player's share into it. |
| Collect | The Player moves the balance of their Claim account to their wallet. |
| Deadline | The moment after which anyone may Settle a Loan. It is the end of the Buyback Window minus a buffer, or the Longest Loan after the Draw, whichever comes first. |
| Floor | The lowest sale price at which a stranger may Settle before the Recovery Time. It is the Buyback Price in the Quote used for the Draw. |
| Recovery Time | One hour before the end of the Buyback Window. From then anyone may Settle at any price that repays the Loan, even below the Floor. |
| Grace Period | The seven days after a Loan's Buyback Window ends, and never fewer than ten days from the Draw, in which the Player can still Reclaim an unsold Card or Settle it. After it anyone may forfeit the Loan. |
| Forfeit | After the Grace Period, move an unpaid, unsold Card to the Treasury and clear the debt. The Player receives nothing above the debt. For a Lost compressed Card no Card moves: the Loan closes with the same books. |
| Treasury | The one wallet of ours, named in the Config, that receives every forfeited Card, never the caller. |
| Venue | Where the Player's Position lives: a perps exchange. |
| Position | The Player's open trade at a Venue, in the Player's own wallet. The program never holds or reads it. |
| Attestor | Our service key that co-signs a Draw to state when the Card's Buyback Window ends. |
| Settle Bot | Our service that calls Settle at each Deadline. |
| Forfeiture | What happens to a Card whose Loan was not repaid or settled once the Grace Period is over: anyone may call `forfeit`, the Card goes to the Treasury, the debt is cleared and the Player receives nothing above it. The Pool's principal stays counted against the cap as forfeited principal until the admin pays it back. |
| Exit | What ends a Loan: a Reclaim, a Settle or a Forfeit. |
| Receipt account | The Custody's own USDC account, where `cc_buyback` pays a Settle and which the same instruction sweeps and closes. USDC sent there from outside a Settle reduces no debt and goes to the Player of whichever Loan next sweeps it. |
| pNFT | A programmable NFT (Token Metadata `ProgrammableNonFungible`) of Collector Crypt's verified collection, a Card of the second standard. Its Loan has `standard` 1 and its mint is the Loan's Card. |
| Legacy NFT | A plain Token Metadata NFT (token standard 0, `NonFungible`: an SPL Token mint whose mint and freeze authority are its MasterEdition, with no TokenRecord and no rule set) of Collector Crypt's verified collection, a Card of the third standard. Its Loan has `standard` 2 and its mint is the Loan's Card. Collector Crypt's winners feed calls it `nft`. |
| Card standard | Which of the four kinds of asset a Card is: Core (Metaplex Core), pNFT, Legacy NFT or Compressed Card. A Loan records it as `standard` 0, 1, 2 or 3, and it decides how the Card is moved. |
| Compressed Card | A Bubblegum V2 leaf in Collector Crypt's tree and Core collection: no account, only a hash in the tree, moved with a Merkle proof the DAS API gives. Its address is Bubblegum's PDA of the tree and the leaf's nonce. A Pack Split hands one over (ADR 0012), and a Loan takes one as `standard` 3, its asset id as the Loan's Card (ADR 0014). Collector Crypt's winners feed calls it `cnft-core`. |
| Lost compressed Card | A compressed Card the Custody can never move again: Collector Crypt burned it, moved it away or made it non-transferable. A frozen Card is not one: it moves again once thawed. Anyone may close its Loan with `forfeit_lost_compressed` and a proof of what the tree holds now: a drawn Loan once the Grace Period is over, with a Forfeit's books but no Card for the Treasury; a Loan never drawn at once. The Exit builder builds it as that Loan's Forfeit. |
| Payer | The plain wallet that signs a pNFT or legacy NFT transfer, pays for the accounts it creates and receives what it closes (a pNFT's TokenRecord, the emptied token account). At a Deposit it is the Player; at the other instructions it is a separate signer. A compressed Card's transfer has one too, which pays Bubblegum's 6,000-lamport fee: the Player at a Deposit, a separate signer at a Reclaim, the caller at a Settle or a forfeiture. |
| Rent destination | The account named at bytes 1676..1708 of Collector Crypt's policy, which receives the rent of the emptied pNFT or legacy NFT token account in a Settle. |

| Pack Split | Two to six Players share the price of one Pack. Each holds one Answer to a question about the Card that comes out; the Pack is bought only when every Answer is taken, and the Card goes to the holder of the true Answer (ticket 77, ADR 0006). |
| Answer | One of a Pack Split's choices ("Rare: under 300 copies or no count", "Straw Hat", "Kanto"). Its price is its share of the Pack's expected value, in whole cents; the prices add up to the Pack's price. Its share is each tier's stated odds times the insured value of the Cards the Pack holds in it that make the Answer true (ADR 0013). |
| Pack or Pump | The screen that sets what $25 did in a Pack beside what $25 did in every new Solana coin that traded at least $10,000 in its launch hour, bought at the close of that hour and sold 72 hours later. Both sides are sorted into the same four Bands. Opened from a Pack's screen. A chip or an address can set the Pack beside one coin instead: the Pack's worst, typical and top pull against that coin's worst, typical and best three days held, over every start hour of its last 30 days. |
| Band | One of Pack or Pump's four outcomes for $1 in: lost over half (under $0.50 back), lost 10 to 50%, about even or up (from $0.90 to under $2), doubled or more. A coin whose token has under $1,000 of liquidity left is gone, a total loss. |
| Reimbursement pool | Kasor's USDC that backs every paid Pack Split: if no Card is confirmed by the decide deadline, it pays every Player back, so the cost of a lost Card is Kasor's, never a Player's. |
