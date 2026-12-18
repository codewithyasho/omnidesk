# Security Policy

## Reporting a Vulnerability

If you discover a security issue in OmniDesk (such as an authentication bypass, arbitrary file write, or signaling vulnerability), please **do not** open a public issue with exploit details.

Instead, report it privately to the maintainer or open a GitHub Security Advisory on the repository.

## Security Design Overview

- **Zero-Plaintext Challenge-Response Auth:** Viewer PINs and unattended passwords are verified locally on the Host using a per-session random 24-byte SHA-256 nonce challenge.
- **Transport Encryption:** WebRTC streams and DataChannels use DTLS/SRTP end-to-end encryption. Deploy `server/` behind HTTPS/WSS (e.g., Render, Cloudflare Tunnel, or Nginx TLS) when used over the public internet.
- **Sandboxed File Transfers:** Incoming files are sanitized with `path.basename` and written strictly inside `Downloads/OmniDesk`.
