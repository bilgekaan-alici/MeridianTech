# Environment variables

Locally in `web/.env.local` (never committed), in hosting in the provider's encrypted settings. `web/.env.example` lists the
names. Never prefix a secret with `NEXT_PUBLIC_`: that sends it to the browser.

## Web application

| Name | Secret | Needed for | Without it |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | No | Real workspaces | Fictional demo company only |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | No (RLS protects the data) | Real workspaces | Demo only |
| `APP_URL` | No | Links in e-mails, return from payment | Those features stay off |
| `ML_SERVICE_URL` | No | Python analyses on the Models page | Built-in baselines |
| `ML_SERVICE_TOKEN` | **Yes** | Same value as in the ML service | Calls are refused |
| `ANTHROPIC_API_KEY` | **Yes** | Agent texts written by the model | Fixed text templates |
| `AI_PROVIDER` | No | `ollama` or `anthropic` | Ollama if `OLLAMA_MODEL` is set, otherwise Anthropic |
| `OLLAMA_MODEL`, `OLLAMA_BASE_URL` | No | Agent texts from a local model. Address by default `http://127.0.0.1:11434` | Fixed text templates |
| `AI_MODEL` | No | Anthropic model | `claude-opus-5-5` |
| `MARKET_DATA` | No | `off` stops the requests of the Markets page to public price services | Prices are loaded |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `EMAIL_FROM` | No | Invitations, notices, approved reminders | Copy the text or link by hand |
| `SMTP_PASSWORD` | **Yes** | Same | Same |
| `STRIPE_SECRET_KEY` | **Yes** | Subscriptions. Use a test key | Plans are shown, payment is off |
| `STRIPE_WEBHOOK_SECRET` | **Yes** | Checks that an event comes from Stripe | Payment is off |
| `STRIPE_PRICE_STARTER`, `STRIPE_PRICE_GROWTH`, `STRIPE_PRICE_BUSINESS` | No | Price of each plan | Payment is off |
| `STRIPE_LIVE_MODE` | No | `true` allows a live key, so **real charges** | A live key is ignored |
| `SUPABASE_SERVICE_ROLE_KEY` | **Yes, bypasses RLS** | Only the payment webhook | Payment is off |
| `NEXT_DIST_DIR` | No | Set by the browser tests only | `.next` |

## ML service

| Name | Note |
|---|---|
| `ML_SERVICE_TOKEN` | Required in production |
| `ENVIRONMENT` | `production` on the server (set in the Dockerfile) |
| `PORT` | Set by the host |

Supabase Auth settings (site address, redirects, SMTP for sign-up mails, leaked-password protection) are made in the Supabase dashboard.
