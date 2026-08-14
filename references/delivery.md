# Email and TOC Delivery

Create `<workspace>/config/email.json` locally; never commit or paste its password into chat:

```json
{
  "enabled": true,
  "smtp_host": "smtp.example.edu",
  "port": 587,
  "from": "you@example.edu",
  "to": ["you@example.edu"],
  "username": "you@example.edu",
  "password_env": "LITERATURE_DIGEST_SMTP_PASSWORD"
}
```

Set the password in the local environment before the scheduled run. Delivery uses a static complete HTML email body for mail-client compatibility and attaches the interactive `recommendations.html` plus `recommendations.json`. Run `send_email.mjs <report.json> --dry-run` to create `email-preview.eml` without sending.

The report generator embeds `toc_image_url` only if supplied by a source; it never fabricates a graphical abstract.
