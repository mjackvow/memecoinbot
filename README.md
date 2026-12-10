# Poolscope

A Phantom-connected Solana mainnet trading terminal. Connect a wallet, choose a SOL entry amount and exit delay, and select **Start live bot**. Connect alone only loads the wallet balance. Phantom mode requests a wallet signature per swap. Automatic mode uses a separately funded trading wallet.

The scanner checks the first three GeckoTerminal pool pages every 30 seconds. It considers wrapped-SOL Pump.fun and PumpSwap pairs up to 15 minutes old with at least $10,000 reported liquidity. Entries require at least three distinct buyers and two sellers in five minutes. The scanner flags a 25% decline or 100% rise, active mint or freeze authorities, and unreviewed token extensions. Missing mint data blocks entry. Candidates passing these checks are ranked by two-sided participation and liquidity. The thresholds are heuristics. They do not measure future profitability or rule out a liquidity pull. Venue data can lag. One bot position is held at a time. The trade tape displays recent on-chain trades for the selected pool.

PumpSwap orders use the discovered pool address and on-chain reserves, with support for SOL on either side of the pair. The app tries PumpPortal venue and automatic routes when a direct build is unavailable. Transactions are simulated through Solana RPC and signed by the connected wallet. The app checks the signer, simulated SOL spend and token-account change before requesting approval. Slippage is 1%, the requested priority fee is 0.00001 SOL and the local transaction API charges a 0.5% fee. Network, venue and token-account creation costs also apply.

The buy check also consults indexed honeypot and concentration data when available. Reported developer holdings of 15% or more, or top-ten holdings of 80% or more, block the entry. Missing indexed holder coverage is displayed at approval. Optional take-profit, stop-loss and trailing exits compare periodically simulated net sell proceeds with the confirmed wallet cost or the highest observed sell proceeds. The configured time exit still applies.

An unroutable or failed-simulation buy is skipped for two minutes. An unavailable sell remains open, with bounded retry intervals while the bot is running. The My trades view counts completed cycles with positive wallet SOL change, including swap fees and account rent.

The sell timer starts after receipt of the confirmed buy and defaults to 30 seconds. The browser remembers your holding time for new positions. Open positions keep the delay recorded at purchase. A sell requests only the confirmed increase in that mint's balance. Phantom approval, routing, browser scheduling and chain confirmation affect execution. Keep the tab open. Pause stops further requests. An already broadcast transaction can still land. Positions also has a manual sell control.

The browser records the signed transaction ID before broadcasting, reconciles pending signatures against mainnet and derives fills from confirmed transaction metadata. Reconnect the same account and browser to recover the local journal. Reload starts paused. My trades shows swaps submitted through this app on this device. Clearing browser data removes that journal. Open positions remain in the wallet.

**Withdraw SOL** sends a specified amount from the active wallet to a Solana mainnet address. Pause the bot and let any pending transaction settle, then enter the address and amount and review the network fee. Phantom prompts for approval when it is the active wallet. The withdrawal status and transaction link appear under **My trades**.

## Automatic trading

Connect Phantom, choose **Set up automatic trading**, then create a trading wallet with a new password. Save the downloaded encrypted backup. Send only the SOL you want this wallet to control to its displayed address using Phantom. The automatic balance check reserves 0.008 SOL beyond the entry amount for fees and temporary account rent. Choose the size, delay and maximum buy attempts, then click **Start automatic trading**. Each run holds one position at a time and finishes its final exit before stopping at the buy limit. The scanner can remain idle if every candidate is filtered.

The browser signs direct PumpSwap orders after checking the program instructions, pool, both mints, payer, associated accounts, input amount, setup transfers, fee limits and simulation. Automatic mode skips opaque external router transactions. Each signed swap is recorded before broadcast. While running, the bot can resend identical signed bytes for an unseen pending swap. It waits for confirmed receipts before changing positions. Opening a second run for the same wallet in another tab is blocked.

Keep the tab open and the computer awake. Refreshing, disconnecting or changing accounts pauses execution. Unlock the same wallet and start again to resume. Pause to stop new requests. **Return available SOL to Phantom** transfers spendable SOL back to the connected parent address after pending transactions settle. Account rent and unsold tokens remain in their on-chain accounts. Save the encrypted backup and password before clearing browser data. A backup restores signing access; the browser trade journal is separate.

## Development

Run `npm ci`, `npm test` and `npm run build`. Use `vercel dev` for the frontend and API functions. Vercel serves the public directory after the build. Configure the optional server-side `SOLANA_RPC_URL` for a dedicated mainnet endpoint. The default RPCs are shared public services.
