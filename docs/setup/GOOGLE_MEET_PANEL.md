# Google Meet side panel setup

Entomate's panel inside Google Meet is the page `/meet-panel` (`frontend/src/pages/MeetPanel.tsx`, API in
`backend/routes/meetPanel.js`). Google has to be told about it once. No Render or Vercel settings change.

You need a **Google Workspace** account (not @gmail.com), and an admin of that Workspace if it restricts add-ons.
This sets up a **private** app: only people in that Workspace can install it, and Google does not review it.

## 1. Create the Google Cloud project

1. Sign in at https://console.cloud.google.com with the Workspace account and create a new project, for example
   `Entomate Meet private`. Use a new one: a later public listing needs its own project.
2. On the project's home page, copy the **Project number** (digits only, not the project ID).
3. In **APIs & Services** > **Library**, enable **Google Workspace add-ons API** and **Google Workspace Marketplace SDK**
   (the SDK, not "Marketplace API").
4. In **Google Auth Platform** (the OAuth consent screen), choose audience **Internal**. App name `Entomate`, plus your
   support email. Add no scopes.

## 2. Add the panel

1. Open **Google Workspace Marketplace SDK** > **HTTP deployments** > **Create new deployment**.
2. Deployment ID: `entomate-meet`.
3. Paste this, with your project number in place of `PROJECT_NUMBER`:

```json
{
  "addOns": {
    "common": {
      "name": "Entomate",
      "logoUrl": "https://entomate.logosvision.org/icons/icon-256.png"
    },
    "meet": {
      "web": {
        "sidePanelUrl": "https://entomate.logosvision.org/meet-panel?project=PROJECT_NUMBER",
        "addOnOrigins": ["https://entomate.logosvision.org"],
        "logoUrl": "https://entomate.logosvision.org/icons/icon-256.png",
        "darkModeLogoUrl": "https://entomate.logosvision.org/icons/icon-256.png"
      }
    }
  }
}
```

4. Submit, then on the deployment's row choose **Actions** > **Install**. This installs it for your account only.

## 3. Try it

1. Start a call at https://meet.google.com in Chrome on a computer.
2. Open **Meeting tools** (bottom right) > **Your add-ons** > **Entomate**.
3. Press **Sign in**, then **Connect the panel** in the window that opens. If you first had to sign in to Entomate
   there, go back to the call and press **Sign in** once more.
4. Tick the consent box, press **Send the bot**, and admit it when Meet asks.

You do not need step 4 below unless other people in your Workspace should have it.

## 4. Share it with your Workspace (optional)

In **Google Workspace Marketplace SDK** > **App configuration**, set visibility to **Private**, choose the Google
Workspace add-on integration with the deployment from step 2, and then publish from **Store listing**.
**Private or public cannot be changed after it is saved.**

## If something is wrong

| The panel says | Do this |
| --- | --- |
| Setup is not finished | The `sidePanelUrl` has no project number after `?project=`. Edit the deployment. |
| Meet did not answer | Join the call first, then reopen the panel. If it stays, check that the project number matches. |
| Your browser blocked the sign-in window | Allow pop-ups for meet.google.com. |

To look at the panel without Meet, open `/meet-panel?code=abc-defg-hij` with a real call's code in a normal tab.
