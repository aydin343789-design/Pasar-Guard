# F-Droid preparation

The upstream app metadata is in `metadata/ir.pasargad.messenger.yml` and the user-facing Fastlane metadata is in `fastlane/metadata/android/en-US/`.

F-Droid must build and sign its own APK from a tagged source commit. The GitHub Actions APK in Releases is a separately signed convenience build and must not be submitted as the F-Droid binary. The current app is a Capacitor project: the recipe runs the reproducible web build, generates the Android project, syncs Capacitor assets and invokes Gradle. Before opening an fdroiddata merge request, run the recipe with the current fdroidserver tools and fix any dependency/network policy findings.

Checklist before submission:

1. Ensure the public repository contains the complete source and `LICENSE`.
2. Create a version tag matching the metadata version and keep the commit immutable.
3. Run `fdroid import`/`fdroid lint` and `fdroid build` in a clean Debian-based environment.
4. Review the `NonFreeNet` warning: optional Telegram and relay endpoints are user-selected network services.
5. Submit a merge request to `fdroiddata` using the metadata file and request review.
