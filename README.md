# Poolscope

A Phantom-connected Solana mainnet trading terminal. Connect a wallet, choose a SOL entry amount and exit delay, and select **Start live bot**. Connect alone only loads the wallet balance. Phantom mode requests a wallet signature per swap. Automatic mode uses a separately funded trading wallet.

The bot requests current pool data when a live or paper run starts, checks eligible pools as soon as the data arrives, and retries promptly if the feed is stale. The index retains each pool's observation time through caching and partial refreshes. The bot compares server and browser clocks so a device clock offset does not invalidate fresh data.

The scanner prioritizes new launches and migrations. If no newer pool qualifies, it considers active wrapped-SOL PumpSwap pools up to 24 hours old. Pump.fun pools have a 15-minute entry window. Candidates still need at least $10,000 reported liquidity, three buyers and two sellers in five minutes, and the same price and token checks. A 25% decline or 100% rise, active mint or freeze authorities, unreviewed token extensions, or unavailable mint data block entry. The trade tape displays recent on-chain trades for the selected pool.

The app also listens for confirmed Pump and PumpSwap transactions and requests indexed market data when a verified pool appears. When browser subscriptions do not deliver events, server sampling and the index continue. The scanner displays token creation, pool creation and migration separately when those times are available.

PumpSwap orders use the discovered pool address and on-chain reserves, with support for SOL on either side of the pair. The app tries PumpPortal venue and automatic routes when a direct build is unavailable. Transactions are simulated through Solana RPC and signed by the connected wallet. The app checks the signer, simulated SOL spend and token-account change before requesting approval. Slippage is 1%, the requested priority fee is 0.00001 SOL and the local transaction API charges a 0.5% fee. Network, venue and token-account creation costs also apply.

The buy check also consults indexed honeypot and concentration data when available. Reported developer holdings of 15% or more, or top-ten holdings of 80% or more, block the entry. Missing indexed holder coverage is displayed at approval. Optional take-profit, stop-loss and trailing exits compare periodically simulated net sell proceeds with the confirmed wallet cost or the highest observed sell proceeds. The configured time exit still applies.

An unroutable or failed-simulation buy is skipped for two minutes. An unavailable sell remains open, with bounded retry intervals while the bot is running. The My trades view counts completed cycles with positive wallet SOL change, including swap fees and account rent.

The sell timer starts after receipt of the confirmed buy and defaults to 30 seconds. The browser remembers your holding time for new positions. Open positions keep the delay recorded at purchase. A sell requests only the confirmed increase in that mint's balance. Phantom approval, routing, browser scheduling and chain confirmation affect execution. Keep the tab open. Pause stops further requests. An already broadcast transaction can still land. Positions also has a manual sell control.

The browser records the signed transaction ID before broadcasting, reconciles pending signatures against mainnet and derives fills from confirmed transaction metadata. Reconnect the same account and browser to recover the local journal. Reload starts paused. My trades shows swaps submitted through this app on this device. Clearing browser data removes that journal. Open positions remain in the wallet.

**Withdraw SOL** sends a specified amount from the active wallet to a Solana mainnet address. Pause the bot and let any pending transaction settle, then enter the address and amount and review the network fee. Phantom prompts for approval when it is the active wallet. The withdrawal status and transaction link appear under **My trades**.

## Automatic trading

Connect Phantom, choose **Set up automatic trading**, then create a trading wallet with a new password. Save the downloaded encrypted backup. Send only the SOL you want this wallet to control to its displayed address using Phantom. The automatic balance check reserves 0.008 SOL beyond the entry amount for fees and temporary account rent. Choose the size, delay and maximum buy attempts, then click **Start automatic trading**. Each run holds one position at a time and finishes its final exit before stopping at the buy limit. The scanner can remain idle if every candidate is filtered.

The browser signs direct PumpSwap orders after checking the program instructions, pool, both mints, payer, associated accounts, input amount, setup transfers, fee limits and simulation. Automatic mode skips opaque external router transactions. Each signed swap is recorded before broadcast. While running, the bot can resend identical signed bytes for an unseen pending swap. It waits for confirmed receipts before changing positions. Opening a second run for the same wallet in another tab is blocked.

Before an automatic buy, the bot estimates an exit against current on-chain reserves and a stress scenario with 20% less liquidity and a competing sale equal to 1% of the remaining token reserve. It rejects entries when the stressed quote recovers less than 85% of the entry amount and modeled entry network fee. This scenario is a sizing filter. Actual withdrawals, price moves and execution may exceed its assumptions. **Liquidity** on supported pool rows shows the estimates and the largest LP token accounts when available. An account owner alone does not establish that liquidity is locked. Existing positions show current and stressed sell quotes when available.

Keep the tab open and the computer awake. Refreshing, disconnecting or changing accounts pauses execution. Unlock the same wallet and start again to resume. Pause to stop new requests. **Return available SOL to Phantom** transfers spendable SOL back to the connected parent address after pending transactions settle. Account rent and unsold tokens remain in their on-chain accounts. Save the encrypted backup and password before clearing browser data. A backup restores signing access; the browser trade journal is separate.

## Journal, paper trading and replay

**Journal & replay** records screened candidates, quotes, simulation outcomes, attempted orders and confirmed results in this browser. Export the journal as JSON before clearing browser data. The journal excludes signing secrets and signed transaction bytes. **My trades** shows closed SOL results, failed transaction fees when available, and the latest estimated exit value of open positions.

Start a paper run without connecting a wallet. Paper trading uses the selected trade size and hold, obtains a later quote before simulating entry, and samples the token's sell quotes through the observation window. Replay compares the same observed entries using the original hold or a new hold. It uses the first fresh quote observed at or after each exit deadline and leaves missed exits unresolved. The estimates include AMM fees and 0.000015 SOL per swap for network fees. Live slippage, account creation costs, and other confirmation effects can differ. This replay uses observations recorded by paper trading in this browser. Results include closed P&L, closed drawdown, and the open cost of unresolved positions.

## Development

Run `npm ci`, `npm test` and `npm run build`. Use `vercel dev` for the frontend and API functions. Vercel serves the public directory after the build. Configure the optional server-side `SOLANA_RPC_URL` for a dedicated mainnet endpoint. The default RPCs are shared public services.
