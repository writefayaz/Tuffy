# Install Tuffy

Tuffy is a web application with a PostgreSQL database. The simplest way to run both is
Docker Compose.

## What you need

- Docker with Docker Compose (Docker Desktop includes both).
- About 1 GB of free disk space.

## Start it

```bash
git clone https://github.com/writefayaz/Tuffy.git
```

```bash
cd Tuffy
```

```bash
docker compose up --build
```

The first build downloads packages and takes a few minutes. When the log shows
`Ready`, open http://localhost:3000.

## First run

1. **Create the first account.** The first account can always be created, and it becomes
   the owner of the first organisation. After that, new accounts are added by an
   administrator unless you set `ALLOW_SIGNUP=true`.
2. **Create an organisation.** Give it a name and a short code. The short code starts
   every record number, for example `MF-RISK-001`.
3. **Look around.** On the Projects page, choose **Load a sample programme**. It creates
   a fictional programme with something in every module. Delete it when you are done.
4. **Create your own project** with **New project**. Choose the project type; it decides
   the starter plan, gate criteria and which modules are switched on.

## Settings

Set these as environment variables, or in a `.env` file next to `docker-compose.yml`.

| Setting | What it does | Default |
|---|---|---|
| `TUFFY_PORT` | The port Tuffy listens on | `3000` |
| `POSTGRES_PASSWORD` | The database password. Change it before real use | `tuffy` |
| `ALLOW_SIGNUP` | `true` lets anyone create an account | `false` |
| `COOKIE_SECURE` | Set to `true` once Tuffy is served over https | `false` |
| `APP_URL`, `OIDC_*` | Single sign-on. See [sso.md](sso.md) | not set |
| `SMTP_*`, `MAIL_FROM` | Email notifications. See [email.md](email.md) | not set |
| `ANTHROPIC_API_KEY` | A Claude API key for the optional AI agents | not set |
| `NPM_CI_FLAGS` | Extra options for the package download during the build | not set |

## If the build fails

- **`ECONNRESET` during `npm ci`.** Your network is dropping parallel downloads. Build
  with fewer at a time: `NPM_CI_FLAGS="--maxsockets=3" docker compose up --build`.
- **Port already in use.** Choose another: `TUFFY_PORT=8080 docker compose up --build`.

## Before real use

- Set a real `POSTGRES_PASSWORD`.
- Put Tuffy behind https (a reverse proxy such as Caddy or nginx), then set
  `COOKIE_SECURE=true`.
- Back up two Docker volumes together: `tuffy-db` (the database) and `tuffy-files`
  (uploaded documents).
- Read [SECURITY.md](../SECURITY.md).

## Upgrade

```bash
git pull
```

```bash
docker compose up --build
```

Tuffy brings the database up to date when it starts. Back up both volumes first.

## Run it without Docker

You need Node.js 22 and PostgreSQL 16. Copy `.env.example` to `.env.local`, set
`DATABASE_URL`, then run `npm install`, `npm run db:migrate` and `npm run dev`.
