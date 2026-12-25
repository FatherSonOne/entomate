# Outlook calendar setup

Outlook uses Microsoft Graph (`backend/services/outlookCalendar.js`). The option stays hidden in the app until
`MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET` are both set on the backend.

## Register the app

1. Sign in at https://entra.microsoft.com with a **work or school** account that can register apps. A personal
   Outlook.com account has no directory to register in. If that is all you have, create a free Azure account first, which
   makes one. An app registered with a personal account can never be publisher verified.
2. **App registrations** > **New registration**.
   - Name: `Entomate` (people see this on the consent screen)
   - Supported account types: the option for **any organizational directory and personal Microsoft accounts**
   - Redirect URI: platform **Web**, `https://entomate.onrender.com/api/calendar/callback`
3. Copy the **Application (client) ID** from Overview.
4. **API permissions** > **Add a permission** > **Microsoft Graph** > **Delegated permissions**: `User.Read`,
   `Calendars.ReadWrite`, `Calendars.Read.Shared`, `offline_access`.
5. **Certificates & secrets** > **New client secret**. Copy the **Value** (not the Secret ID); it is shown once.
   It lasts at most 24 months. Outlook calendars stop syncing when it expires, so set a reminder to replace it.
6. **Branding & properties**: add the home page, terms (`/terms`) and privacy (`/privacy`) addresses.

## Backend

Set `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET` on Render and let it redeploy. `MICROSOFT_REDIRECT_URI` is only
needed if the callback is not `RENDER_EXTERNAL_URL` + `/api/calendar/callback`. `GET /api/calendar/status` returns the
exact redirect URI in `outlook.redirectUri`; it must match the registration character for character.

## Who can connect

- Personal Outlook.com accounts: anyone, after the consent screen.
- Work and school accounts: since late 2025 Microsoft's default policy no longer lets people approve calendar access for
  third-party apps themselves. A Microsoft 365 admin approves Entomate once for the organization, using **Copy admin
  approval link** in Settings > Integrations > Calendar.
- [Publisher verification](https://learn.microsoft.com/en-us/entra/identity-platform/publisher-verification-overview)
  (free, needs a Microsoft AI Cloud Partner Program account) removes the "unverified" warning admins see.

## Behaviour that differs from Google

- One calendar per person. Connecting Outlook replaces Google, and turns auto-join off, as switching Google accounts does.
- Outlook emails every guest when an event is created, so the backend refuses to create an event with guests unless the
  request allows notifications.
- Repeating events cannot be created from Entomate in Outlook.
