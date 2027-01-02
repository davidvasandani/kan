# Kan mobile

The Kan app for iOS and Android, built with Expo. It talks to any Kan server (Kan Cloud or self-hosted) through `@kan/api-client`.

## Running locally

1. In `.env`, add `exp://` to `BETTER_AUTH_TRUSTED_ORIGINS` (comma-separated) so the server accepts Expo Go's callback address. Then start Kan from the repository root with `pnpm dev`.
2. In another terminal, run `pnpm --filter @kan/mobile start`.
3. Open the app:
   - **iOS Simulator:** press `i`. Start with `EXPO_PUBLIC_KAN_SERVER=http://localhost:3000` to use your local Kan instead of kan.bn, or pick it under "Use a different server".
   - **A phone:** scan the QR code with Expo Go, and use `http://<your computer's LAN IP>:3000` as the server.

## Color theme

On **Boards**, tap the workspace name at the top, then **App Settings**.
Choose **Dark**, **Light** or **System** under **Color Theme**. System follows
your device’s appearance and is the default. Kan remembers the choice on
this device across workspaces and accounts.

<img src="docs/app-settings.png" width="310" alt="App Settings showing Dark selected under Color Theme" />

## Share to Kan on iOS

Share a web link or selected text and choose **Kan** in the iOS share sheet.
For a link, Kan suggests a short title from the search terms, the last part
of the path, or the hostname. Tap the preview to see the full address.
Kan does this on your device without loading the page.

Tap **Save Draft**, then open Kan and go to **Boards**. Tap the draft to edit
the suggested title and description. The description keeps the full link.
Choose a board and list, then tap **Create card**.
Closing the sheet keeps the original share. Use **Discard draft** to delete it.

Drafts stay on the device and anyone using Kan there can review them, even
after switching accounts. The extension requires a native build. Run Expo
prebuild and install the iOS pods to generate the target. For device builds
sign the extension with the app's bundle ID followed by `.share`.

<img src="docs/share-preview.png" width="310" alt="A collapsed Google search preview showing weekend hiking trails and the source host" />

To run the link summary tests from `apps/mobile` on macOS, use

```sh
swiftc modules/kan-share/ios/ShareLinkSummary.swift tests/ShareLinkSummaryTests.swift -o /tmp/kan-share-tests
/tmp/kan-share-tests
```

## Moving cards on iOS

If you can edit cards, hold a card until it lifts. As you drag, nearby
cards slide apart to show where it will land. Release to drop it into the gap.
Hold near the left or right edge to reveal other
lists, or near the top or bottom of a long list to scroll. You can still tap a
card to open its details and change its list there.

<img src="docs/card-drag.png" width="402" alt="A lifted card and the space between its new neighbours on the iOS board" />

## Moving and renaming lists

On iOS, hold the list name or card count until the list lifts. Drag it left
or right and release it in the opening. Hold near an edge to reach lists
off screen. The cards move with their list.

To edit a list name on iOS or Android, open the list’s **…** menu and
choose **Rename**. Both actions require permission to edit lists.

<img src="docs/list-drag.png" width="402" alt="The Ideas list and its three cards lifted to the right of Waiting on iOS" />

## How it connects

- The app signs in to kan.bn by default. Self-hosters switch server from "Use a different server" under the sign-in options; the choice is stored on the device. The app calls `<server>/api/v1` and `<server>/api/auth`.
- Sign-in uses Better Auth's Expo client, which keeps the session cookie in SecureStore and sends it with every API request.
- The sign-in screen shows what the server reports at `/api/auth/sign-in-methods`: social providers (including OIDC, shown as SSO), email and password, and email sign-in codes.
- On iOS against kan.bn, Apple uses the native sign-in sheet. Its token is issued for the app's bundle ID (`bn.kan.app`), so the server needs `APPLE_APP_BUNDLE_IDENTIFIER=bn.kan.app`. It needs a development build: Expo Go's tokens carry Expo's bundle ID. Self-hosted servers use the browser flow below with their own Apple credentials.
- Social sign-in opens an in-app browser. The provider returns to the server's usual callback, and the server sends the session back to the app on its `kan://` scheme (`exp://` in Expo Go during development).
- Email sign-in sends a 6-digit code (Better Auth's email OTP) rather than a magic link, because a link would open the browser instead of the app.

## Internal iOS builds

Set `KAN_IOS_INTERNAL_BUILD_NUMBER` before Expo prebuild and Xcode archive.
This selects the `dev.vasandani.kan` bundle, which connects directly to
`https://kan.vasandani.dev`. Open Kan and choose **Sign in with Cloudflare
Access**.

Cloudflare Managed OAuth allows `dev.vasandani.kan:/oauth/callback`.
The app discovers the authorization server when you sign in. Kan establishes a
session for the verified identity at `POST /api/auth/cloudflare-access`.
Apple's browser session returns an
authorization code protected by PKCE and state. The app keeps the resulting
Access grant and Better Auth cookie in SecureStore and presents both to the
Kan API. Access checks the existing allowlist during authorization and token
refresh. The [Homelab runbook](https://github.com/davidvasandani/homelab/blob/main/docs/kan.md)
covers server configuration and TestFlight.
