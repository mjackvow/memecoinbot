# Poolscope

A Phantom-connected Solana mainnet trading terminal. Connect a wallet, choose a SOL entry amount and exit delay, and select **Start live bot**. Connect alone only loads the wallet balance. Each order needs a Phantom signature.

The scanner checks the latest GeckoTerminal pool page every 30 seconds. It considers wrapped-SOL Pump.fun and PumpSwap pairs up to 15 minutes old with at least $10,000 reported liquidity. Venue data can lag. One bot position is held at a time. The trade tape displays recent on-chain trades for the selected pool.

Transactions are constructed by PumpPortal, simulated through Solana RPC and signed by the connected wallet. The app checks the signer, simulated SOL spend and token-account change before requesting approval. Slippage is 1%, the requested priority fee is 0.00001 SOL and the local transaction API charges a 0.5% fee. Network, venue and token-account creation costs also apply.

The sell timer starts after receipt of the confirmed buy and defaults to five seconds. A sell requests only the confirmed increase in that mint's balance. Phantom approval, routing, browser scheduling and chain confirmation affect execution. Keep the tab open. Pause stops further requests. An already broadcast transaction can still land. Positions also has a manual sell control.

The browser records the signed transaction ID before broadcasting, reconciles pending signatures against mainnet and derives fills from confirmed transaction metadata. Reconnect the same account and browser to recover the local journal. Reload starts paused. My trades shows swaps submitted through this app on this device. Clearing browser data removes that journal. Open positions remain in the wallet.

## Development

Run `npm ci`, `npm test` and `npm run build`. Use `vercel dev` for the frontend and API functions. Vercel serves the public directory after the build. Configure the optional server-side `SOLANA_RPC_URL` for a dedicated mainnet endpoint. The default RPCs are shared public services.
