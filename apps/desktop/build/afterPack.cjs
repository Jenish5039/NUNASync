const fs = require('node:fs')
const path = require('node:path')

/**
 * Optimizes Linux unpacked output before AppImage/tar.gz packaging:
 * 1. Prunes unused Chromium locale .pak files (retains en-US.pak only) to shrink AppImage size.
 * 2. Wraps the Electron binary so X11/XWayland is forced unconditionally when DISPLAY is present
 *    (overriding user env like ELECTRON_OZONE_PLATFORM_HINT=auto on Hyprland/Wayland so
 *    embedded libvlc X11 sub-windows get a real Window XID), and adds --no-sandbox automatically
 *    on distros restricting unprivileged user namespaces (e.g. Ubuntu 24.04+).
 */
exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'linux') {
    return
  }

  const appOutDir = context.appOutDir
  const localesDir = path.join(appOutDir, 'locales')
  if (fs.existsSync(localesDir)) {
    let removed = 0
    for (const entry of fs.readdirSync(localesDir)) {
      if (entry !== 'en-US.pak') {
        fs.rmSync(path.join(localesDir, entry), { force: true })
        removed += 1
      }
    }
    console.log(`[afterPack] Pruned ${removed} unused Chromium locale files`)
  }

  const exeName = context.packager.executableName || 'nunasync'
  const binPath = path.join(appOutDir, exeName)
  const realBinPath = path.join(appOutDir, `${exeName}.bin`)

  if (fs.existsSync(binPath) && !fs.existsSync(realBinPath)) {
    fs.renameSync(binPath, realBinPath)
    const wrapper = `#!/bin/sh
HERE="$(cd "$(dirname "$0")" && pwd)"
OZONE_FLAG=""
if [ -n "$DISPLAY" ]; then
  export ELECTRON_OZONE_PLATFORM_HINT=x11
  OZONE_FLAG="--ozone-platform=x11"
fi
SANDBOX_FLAG=""
if [ -r /proc/sys/kernel/unprivileged_userns_clone ]; then
  if [ "$(cat /proc/sys/kernel/unprivileged_userns_clone 2>/dev/null)" = "0" ]; then
    SANDBOX_FLAG="--no-sandbox"
  fi
fi
if [ -r /proc/sys/kernel/apparmor_restrict_unprivileged_userns ]; then
  if [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = "1" ]; then
    SANDBOX_FLAG="--no-sandbox"
  fi
fi
exec "$HERE/${exeName}.bin" $OZONE_FLAG $SANDBOX_FLAG "$@"
`
    fs.writeFileSync(binPath, wrapper, { mode: 0o755 })
    console.log(`[afterPack] Wrapped ${exeName} with forced X11 + sandbox detection launcher`)
  }
}
