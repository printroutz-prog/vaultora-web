# Vaultora Web Vault

A read-only companion to Vaultora for desktop. Open the site in Safari or another HTTPS browser, select an encrypted `.vaultora` backup and enter its master passphrase. Choose an 8–12 digit web PIN. The next time you open this browser profile, use both credentials.

The app supports desktop backup formats 1–3. It opens accounts, gaming cards, secure notes, recovery codes, and stored authenticators. The saved copy is a snapshot. To update it, remove the browser copy and open a newer encrypted backup. Keep the original backup in Files so you can recover after removing browser data or forgetting the web PIN.

## Storage and delivery

GitHub Pages serves the public static application. File processing and cryptography run on the device, with no application server, uploads, analytics, or hosted user accounts. The encrypted web copy is unique to this browser profile and uses AES-256-GCM with a scrypt-derived key from both credentials, a random salt, and a random nonce. The Windows PIN is device-bound and separate from the web PIN. Your original desktop backup still uses its own master passphrase.

The app clears the open view when you leave it or after five minutes without activity. Copied values use the system clipboard. Encrypted local storage can be cleared by the browser. GitHub Pages project sites on the same account share a browser origin. Protect the related GitHub repositories, Pages deployments, and repository write access. Anyone who controls the delivered app code could change how it handles an unlocked vault.

## Rebuild

Install dependencies with `npm ci`. Run `npm run build` to bundle the scrypt worker into `docs/crypto-worker.js`. Serve `docs/` on HTTPS or localhost for testing. GitHub Pages deploys the `docs` directory. The bundled scrypt implementation uses noble-hashes under MIT. See `docs/noble-hashes-LICENSE.txt`.
