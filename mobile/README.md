# ManAgeX resident app for iPhone and Android

The resident app is one web app (`resident-app.html`) served by the ManAgeX server. Residents can use it three ways:

1. **In the phone's browser**, at the server's address.
2. **Installed from the browser** ("Add to Home Screen" on iPhone, "Install app" on Android). It then opens full screen with its own icon. This needs nothing from an app store. The pieces are `manifest.webmanifest`, `sw.js` and `assets/icons/` in the repository root.
3. **As a native app** built from this folder with Capacitor. The native app is a thin shell: it opens the same resident app from the server, so a change on the server reaches every phone without a new app release.

## Building the native apps

```bash
cd mobile
npm install
npx cap sync
```

**iPhone** (needs Xcode):

```bash
npx cap open ios
```

Choose a simulator or a connected iPhone and press Run. For a real phone or the App Store, set your Apple developer team under Signing & Capabilities.

**Android** (needs Android Studio, which brings the Java it needs):

```bash
npx cap open android
```

Or from the command line, a debug build that can be copied to a phone:

```bash
cd android
JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home" ANDROID_HOME=~/Library/Android/sdk ./gradlew assembleDebug
```

The file is `android/app/build/outputs/apk/debug/app-debug.apk`.

## Settings

`capacitor.config.json` holds the app's identifier (`com.blugraph.managex.resident`), its name, and the server address it opens. Change `server.url` and `server.allowNavigation` when the server moves to its own domain, then run `npx cap sync`.

## Before publishing to the stores

- **Apple** often rejects apps that only show a website (App Review guideline 4.2). Expect to add something native, such as push notifications for visitor arrivals and notices, before it is accepted.
- Both stores need a developer account, a privacy policy page, screenshots, and release signing keys. None of that is set up here.
- Sign-in stays on the phone as a cookie for 14 days, the same as in the browser.
