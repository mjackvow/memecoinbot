# memecoinbot
Poolscope is a Solana new-pool paper trading terminal. Connect Phantom or Solflare, then select Run bot. The browser requests the wallet public address and stores a separate simulated portfolio per address in localStorage. Keep the tab open to scan. Browser throttling or sleep can delay scans. Closing the page pauses execution. Reconnect and run to resume your saved portfolio.

The Vercel function at /api/pools reads GeckoTerminal's Solana new_pools feed and batch pool marks. It uses only the first discovery page. The public feed is cached and can miss launches. A new pool may contain an existing token. Paper fills apply 1% slippage and 0.3% fees per side. They are estimates, and the paper ledger is held on this device.

The starting portfolio is 1 SOL. New wrapped-SOL quote pools qualify up to age 15 minutes at $10,000 or more in liquidity. The bot allocates 0.02 SOL per entry, holds up to three positions, and exits on +25% or −15% proceeds after modeled costs. Each mint is entered once. Missing prices keep positions open.

Use Vercel CLI dev for local development. Run node --test to check the simulation. Deploy from main using Vercel's Other preset and public output directory.
