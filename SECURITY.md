# Security

## Reporting a vulnerability

Please report security problems privately through GitHub's "Report a vulnerability"
button on the repository's Security tab. Do not open a public issue.

Include what you found, how to reproduce it and which version you used. You should get
a first answer within a week.

## Supported versions

Tuffy is in early development. Only the latest release receives security fixes.

## Notes for people who run Tuffy

- Serve Tuffy over https and remove `COOKIE_SECURE=false` once you do.
- Change the database password in `docker-compose.yml` before real use.
- Leave `ALLOW_SIGNUP` off unless you want anyone who can reach the site to register.
- Passwords are stored as scrypt hashes. Sessions are random tokens stored as hashes.
- AI agents are off by default. If you give the server a Claude API key and switch AI on
  for an organisation, the notes people paste into an agent and the project's figures
  (including budget figures) are sent to the Claude API when an agent runs. Agents have no
  tools and can only propose records; a person must accept each one.
- Uploaded documents are served as downloads, never shown inside the app, and are stored
  under random names in the storage folder.
