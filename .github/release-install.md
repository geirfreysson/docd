## Install

| Platform | File |
|---|---|
| macOS (Apple Silicon) | `DOCD-<version>-mac-arm64.dmg` |
| Linux (x64) | `DOCD-<version>-linux-x86_64.AppImage`, or `DOCD-<version>-linux-amd64.deb` for Debian/Ubuntu |
| Windows (x64) | `DOCD-<version>-windows-x64-setup.exe` |

Each file has a `.sha256` next to it. The files without a version number are the same
build, with a link that always points at the latest release.

- **macOS:** open the DMG and drag DOCD to Applications. The app is Developer ID signed and
  notarized by Apple.
- **Windows:** the installer isn't signed yet, so SmartScreen may warn: choose
  **More info › Run anyway**. It installs for the current user, no admin rights needed.
- **Linux:** `chmod +x DOCD-*.AppImage` and run it, or `sudo apt install ./DOCD-*-linux-amd64.deb`.
