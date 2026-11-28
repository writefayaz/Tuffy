# Email notifications

Tuffy can email people when something needs them, and send a short summary each morning.
It uses any SMTP server: your company's mail relay, Microsoft 365, Google Workspace,
Amazon SES, Mailgun and so on. With no mail server set up, Tuffy sends no email at all.

Email is set up once per installation, by whoever runs the server.

## What is sent

| Email | Who gets it | When |
|---|---|---|
| Assigned to you | The person a task, action, issue, risk or test case is given to | As soon as it is assigned, unless they assigned it to themselves |
| Your approval is needed | The named approver of a decision or change request | When approval is requested |
| Approved, rejected or changes requested | The person who asked for the approval | When the approver answers |
| Daily summary | Everyone with something waiting | Once a day, from the digest hour |

The daily summary lists what is overdue, what is due in the next seven days, approvals
waiting for you, and your open risks and issues. It is not sent on a day when nothing is
waiting. A plan import does not send emails.

## Set it up

Set these as environment variables, or in the `.env` file next to `docker-compose.yml`,
then restart Tuffy.

| Setting | Needed | What it is |
|---|---|---|
| `APP_URL` | Yes | The public address of Tuffy, used for links in emails |
| `SMTP_HOST` | Yes | Your mail server |
| `MAIL_FROM` | Yes | The sender, for example `Tuffy <tuffy@example.com>` |
| `SMTP_PORT` | No | Default `587` |
| `SMTP_USER`, `SMTP_PASSWORD` | No | If your mail server needs a sign-in |
| `SMTP_SECURE` | No | `true` for a connection encrypted from the start. Default: `true` on port 465, otherwise the connection is upgraded with STARTTLS when the server offers it |
| `DIGEST_HOUR` | No | The hour (0 to 23) from which the daily summary goes out. Default `7` |
| `TZ` | No | The server's time zone, for example `Asia/Dubai`, so the digest hour means local time |

## Check that it works

Sign in, open **My work**, open **Email settings** at the bottom and choose **Send me a
test email**. If it fails, the server log has the reason.

## What each person can choose

Under **My work**, **Email settings**, each person can switch off the notifications, the
daily summary, or both.

## Things to know

- Emails are queued in the database with the change they report and sent within about a
  minute. If the mail server is down, Tuffy tries again after 5, 10, 15 and 20 minutes,
  then gives up on that email.
- Emails are plain: a greeting, what happened, and a link. They hold record titles, so
  treat your mail server as you would any system that carries project information.
- One time zone applies to everyone on an installation.
