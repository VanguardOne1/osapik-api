# osapik

`osapik` turns one local Ollama model into a temporary API key.

Run it, choose a model, copy the key, and use it while the terminal stays open.
When you press `Ctrl+C`, the key stops working.

## Requirements

- Node.js 20+
- Ollama installed and running
- at least one Ollama model already downloaded

## Run From Source

```powershell
npm install
npm run build
node dist/index.js share
```

What happens:
- `osapik` starts
- it shows your local Ollama models
- you choose one
- it prints a working API key

If you want the full details too:

```powershell
node dist/index.js share --details
```

## Windows One-Click Start

On Windows, you can just double-click:

```text
Open Osapik.cmd
```

That opens a terminal and starts `osapik` automatically.

## Local Network Mode

If you want to share only on the same Wi-Fi / LAN:

```powershell
node dist/index.js start
```

## Pack A Windows Release

```powershell
npm run release:local
```

Then open:

```text
release/Open Osapik.cmd
```

## How To Share The Key

1. Start `osapik`.
2. Choose your model.
3. Copy the API key.
4. If needed, run `share --details`.
5. Send the `Base URL` and `API Key`.
6. Keep the terminal open while the key is being used.
7. Press `Ctrl+C` to revoke it.

## Useful Commands

```powershell
node dist/index.js --version
node dist/index.js share
node dist/index.js share --details
node dist/index.js start
npm run release:local
```

## Notes

- `share` uses the osapik relay for temporary public sharing
- `start` is for local/LAN use
- the key is temporary
- stopping the process revokes the key immediately
- `osapik` currently supports Ollama only

## Support

If this helped you, you can support here: paypal.me/VabguardOne
