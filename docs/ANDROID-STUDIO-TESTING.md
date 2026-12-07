# Capacitor Android Studio test builds

This guide is for the checked-in **`android/` Capacitor project**, not the separate Kotlin `native-android/` preview and not the Bubblewrap/TWA APK workflow. The app packages the web assets from `public/`, as configured in `capacitor.config.ts`. A Capacitor WebView is an Android application package, but packaging alone does not provide native clinical workflows or secure offline operation.

## Prepare a synthetic-data debug build

1. Use a reviewed checkout of the intended branch, Node.js 22 or later, Android Studio and an Android SDK/toolchain compatible with the checked-in Gradle configuration. The project specifies compile/target SDK 36 and minimum SDK 24; allow Android Studio to report any missing compatible components. Do not place server credentials in the project or APK.
2. From the repository root, run:

   ```sh
   npm ci
   node tools/sync-lovable.mjs
   python3 v6/build.py
   npx cap sync android
   ```

   Re-run the bundle and sync steps after web changes, before each Android build. `cap sync` copies `public/` into Android's generated assets; a stale copy tests old code. Do not run this in a checkout with unsaved work that those builders would overwrite.
3. Open **`android/`** as the project in Android Studio, wait for Gradle sync, and build a **debug** APK or run on an emulator/device. Record the commit, build variant, device, Android and WebView versions, test backend and test result. Never use the debug key for production or publish a debug APK as a release.
4. Exercise only synthetic data on an isolated test installation. No emulator, Android SDK or Java toolchain was available in the editing environment used for this guide; the commands above copied assets successfully, but **Gradle compilation, installation, and device behavior have not been verified here**.

## Known online integration blocker

`v6/src/sync6.js` resolves native API paths to the hosted origin, but the server's `api/index.js` rejects cross-origin state-changing requests and uses a `SameSite=Strict`, HttpOnly device cookie. The client also uses `credentials: 'same-origin'`. The API does not currently advertise a CORS policy for a separate WebView origin. A packaged WebView therefore cannot be assumed to authenticate or write to the live service: routing the URL alone is not enough. Check the actual origin, cookie handling, preflight, session lifecycle and refusal behavior in an isolated test. Do **not** disable the origin check, broaden CORS or copy a privileged server secret into the APK as a shortcut. Design and review an appropriate Android authentication/transport solution before changing this boundary.

## Offline and hardware release gates

The legacy offline sign-in verifier and local fallback are paused in the updated client; older clients can still offer them. Previously stored credentials are retained, not migrated or erased. The legacy setting allowed 14 days while the managed-device requirements specify at most 24 hours; this pause does not implement that requirement. Device revocation cannot be checked while disconnected. The existing local outbox is not an encrypted durable clinical queue, and some failure/partial-ack cases remain unsafe. The checked source manifest sets `allowBackup` and `usesCleartextTraffic` to `false` and references backup and extraction rules that explicitly exclude nine separately declared storage domains; the instrumentation package expectation matches the app ID. These source settings do not prove merged APK behavior, erase past backups, encrypt storage, or guarantee all OEM/device-transfer and network paths are blocked. The existing FileProvider also declares broad external and cache roots; its effective grants and necessity need native security review. Follow [offline security requirements](OFFLINE_SECURITY_REQUIREMENTS.md) before clinical data is used; do not delete existing held work as a migration shortcut.

Camera/scanner, microphone, stylus, signatures, USB and network printing require platform permissions, integration and real hardware tests. A web print dialog is not evidence that all USB or network printers work. The separate private storage and malware scanning services required for secure uploads are not yet available. A production release also needs managed signing keys, privacy/security review, supported-device tests and an approved update/rollback strategy. Never enter real patient information into an unverified test APK.
