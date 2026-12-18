# Contributing to OmniDesk

Thank you for helping make **OmniDesk** better!

## Getting Started

1. Fork and clone the repository:
   ```bash
   git clone https://github.com/codewithyasho/omnidesk.git
   cd omnidesk
   ```
2. Install dependencies and download the Electron binary:
   ```bash
   npm run setup
   ```
3. Run tests before and after making changes:
   ```bash
   npm test
   ```

## Project Layout

- `server/` — Node.js Express + WebSocket signaling & fallback relay server and browser Web Controller (`server/public/`)
- `desktop/` — Electron cross-platform Desktop App (`main.js`, `preload.js`, `renderer/`, and native FFI input engine in `desktop/input/`)
- `scripts/` — Setup, Cloudflare tunnel, and cross-platform helper scripts
- `tests/` — Automated unit & integration tests using Node's built-in test runner (`node --test`)

## Pull Request Guidelines

- Keep changes focused and well-tested (`npm test` must pass).
- Never commit secrets, personal tokens, or build outputs (`desktop/dist/`, `node_modules/`).
- Document any new environment variables or OS permissions in `README.md` and `USER_GUIDE.md`.
