# Authentication and authorization

## In short

1. `POST /api/identity/auth/login` with e-mail and password returns a **JWT access token**, valid for **one hour**.
2. Send it on every call: `Authorization: Bearer <token>`.
3. The token carries your **roles**; each endpoint allows certain roles. A missing or invalid token gives `401`, a
   role that is not allowed gives `403`.

![Authentication sequence](diagrams/sequence-auth.png)

*Source: [diagrams/sequence-auth.mmd](diagrams/sequence-auth.mmd)*

## The token

| Property | Value |
|---|---|
| Format | JSON Web Token, signed with HMAC-SHA256 (`HS256`) |
| Claims | `sub` = user ID, `roles` = list of roles, `iss` = `exo-identity`, `iat`, `exp` |
| Lifetime | 3,600 seconds (`expiresIn` in the sign-in answer) |
| Refresh | None. After one hour sign in again (the web interface opens a sign-in dialog and keeps the page) |
| Where it is checked | Twice: by the gateway, and again by the service that handles the request (signature, issuer, expiry), so a service never trusts a request only because it came through the network |

Roles are written into the token at sign-in. If an administrator changes your roles, the change applies from your
next sign-in. A token also stays valid until it expires when the account is deactivated: only
`GET /api/identity/users/me` checks the account itself (`401 The account no longer exists`). Tokens cannot be revoked
before they expire; the one-hour lifetime limits this.

## Who can call what

| Role | Can |
|---|---|
| *no token* | Sign in, register, reset a password; list parameters; read one model version; read a public result |
| any signed-in user | Read own account; list datasets and model versions; list, read and share own results |
| `researcher` | Upload spectra, start and follow retrievals and batches (`/api/retrieval/...`) |
| `curator`, `admin` | Search the registry and export shared or public results; read the input spectrum of a shared result |

Every operation under `/api` in the reference states its roles under **Who can call it** and in `x-roles`. The rules are in the
code (`@Roles` and `@Public` decorators), which also write them into the generated descriptions; the bundle stops if
the reference says otherwise, and the contract test calls every protected operation without a token (must answer
401) and every role-limited operation with a user who lacks its roles (must answer 403; `getJobSpectrum` is open to all
three roles, so it has no such user).

What a user can see also depends on ownership, not only on roles:

- a result is visible to its owner; to curators and administrators only after the owner shared it;
- jobs, batches and spectra are visible only to their owner (a curator reads the input spectrum of a job only when its
  result is shared or public);
- for things you may not see the answer is `404`, the same as for things that do not exist, so IDs of private
  objects cannot be confirmed by guessing.

## Accounts and passwords

- `POST /api/identity/auth/register` creates an account with the role `researcher`. Other roles are given by an
  administrator.
- Passwords: 10 to 128 characters, at least one letter and one digit. They are stored only as Argon2id hashes.
- A wrong e-mail and a wrong password get the same answer (`401 E-mail or password is not correct`), and an unknown
  e-mail is checked against a fixed password hash, so neither the answer nor its time tells whether an account exists.
  Registration does tell it (`409` for a used e-mail); that is the price of a clear message there.
- Password reset: `POST /api/identity/auth/password-reset` answers `202` with the same text whether or not the account
  exists. Two things can still hint that an account exists: a failure of the mail server (`503`, because an e-mail is
  only sent to an existing account), and the time the answer takes, because the e-mail is sent before the answer. The e-mail holds a single-use link valid for 30 minutes; only a SHA-256 hash of its token is stored.
  A new link is sent at most once a minute per account. `POST /api/identity/auth/password-reset/confirm` sets the new
  password and cancels every other open link of the account.

## Service-to-service calls

Services call each other inside the Docker network. Internal endpoints (paths with `/internal/`, for example the
retrieval service storing a result in the registry) need a shared secret in the header `x-internal-token`. The gateway
refuses every `/internal/` path from outside with `404`, so these endpoints are not part of the public API and are
documented only in the per-service descriptions ([`reference/services`](../reference/services)) and in
[Architecture](architecture.md).

## Security warnings

> **Keep the token secret.** Anyone who has it acts as you until it expires. Do not put it into URLs, logs, screenshots
> or the repository. The web interface keeps it in `sessionStorage`, so it is gone when the tab closes.

> **HTTP only on your machine.** The sandbox runs on `http://localhost`. A deployment must put HTTPS in front of the
> gateway; tokens and passwords must never cross a network in plain HTTP.

> **Secrets come from `.env`.** `JWT_SECRET` and `INTERNAL_TOKEN` must be long random values of your own, different
> from each other (`.env.example` lists them; for example `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).
> Whoever knows `JWT_SECRET` can create tokens for any user and role.

- No CORS headers are sent: a browser page from another origin cannot call the API. The web interface is served from
  the same origin and forwards `/api` to the gateway.
- The rate limit applies per user on protected paths, and per IP address on public paths such as the sign-in
  ([Rate limits](rate-limits.md)).
- Every call has a correlation ID; sign-ins and password resets are written to the identity service's action log
  with it.
