#!/usr/bin/env bash
# gemini-code installer — macOS and Linux. One line does everything:
#
#   curl -fsSL https://raw.githubusercontent.com/aayxshkumar/gemini-code/main/install.sh | bash
#
# - installs Node.js 20+ and Python 3.10+ with Homebrew on macOS if they're missing
# - clones and builds gemini-code into ~/.gemini-code/app (a git checkout of main)
# - sets up the desktop app (a Python venv with PySide6)
# - puts `gemini-code` and `gemini-code-ui` in ~/.local/bin and adds that to your PATH
#   (~/.zshrc, ~/.bashrc / ~/.bash_profile), plus "Gemini Code.app" in ~/Applications on macOS
#
# Run it again to update. Your Chrome profile and settings in ~/.gemini-code are kept.
# No sudo. Options (environment variables):
#   GEMINI_CODE_REF=<branch|tag>   what to install (default main)
#   GEMINI_CODE_NO_UI=1            skip the desktop app
#   GEMINI_CODE_NO_PATH=1          don't touch shell profiles
#   PREFIX=<dir>                   where the launchers go (default ~/.local/bin)
set -euo pipefail

REPO="${GEMINI_CODE_REPO:-aayxshkumar/gemini-code}"
REF="${GEMINI_CODE_REF:-main}"
GIT_URL="${GEMINI_CODE_GIT_URL:-https://github.com/$REPO.git}"
HOME_DIR="${GEMINI_CODE_HOME:-$HOME/.gemini-code}"
APP_DIR="$HOME_DIR/app"
PREFIX="${PREFIX:-$HOME/.local/bin}"

bold() { printf '\033[1m%s\033[0m\n' "$1"; }
info() { printf '  %s\n' "$1"; }
ok()   { printf '  \033[32m✓\033[0m %s\n' "$1"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$1"; }
die()  { printf '  \033[31m✗\033[0m %s\n' "$1" >&2; exit 1; }

bold "gemini-code installer"
echo

# ---------------------------------------------------------------- platform
OS="$(uname -s)"
case "$OS" in
  Darwin) PLATFORM="macOS" ;;
  Linux)  PLATFORM="Linux" ;;
  *)      die "Unsupported OS: $OS. Windows users: use install.ps1 (see the README)." ;;
esac
ok "Platform: $PLATFORM"

# Homebrew lives outside the default PATH of a non-login shell (curl | bash).
for b in /opt/homebrew/bin /usr/local/bin "$HOME/.linuxbrew/bin" /home/linuxbrew/.linuxbrew/bin; do
  if [ -x "$b/brew" ]; then
    case ":$PATH:" in *":$b:"*) ;; *) PATH="$b:$PATH" ;; esac
  fi
done
export PATH
HAVE_BREW=""
if command -v brew >/dev/null 2>&1; then HAVE_BREW="yes"; fi

brew_install() {
  # $1 = formula, $2 = what it's for
  if [ -n "$HAVE_BREW" ]; then
    info "Installing $1 with Homebrew ($2)..."
    brew install "$1" >/dev/null || die "brew install $1 failed"
    hash -r
    return 0
  fi
  return 1
}

# ------------------------------------------------------------------- git
if ! command -v git >/dev/null 2>&1; then
  brew_install git "to fetch the source" || die "git is required. macOS: xcode-select --install · Linux: install git with your package manager"
fi
ok "git $(git --version | awk '{print $3}')"

# ------------------------------------------------------------------- node
node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }
if ! command -v node >/dev/null 2>&1 || [ "$(node_major)" -lt 20 ]; then
  brew_install node "Node.js 20+" || die "Node.js 20+ is required (found: $(node -v 2>/dev/null || echo none)).
     macOS:  install Homebrew (https://brew.sh), then re-run this, or: brew install node
     Linux:  https://nodejs.org/en/download/package-manager  ·  or: nvm install 20"
  [ "$(node_major)" -ge 20 ] || die "Node.js 20+ still not first on PATH (found $(node -v)). Try: nvm install 20 && nvm use 20"
fi
command -v npm >/dev/null 2>&1 || die "npm is missing (it ships with Node.js)"
NODE_BIN="$(command -v node)"
ok "Node.js $(node -v)"

# ----------------------------------------------------------------- chrome
CHROME_FOUND=""
if [ "$PLATFORM" = "macOS" ]; then
  if [ -d "/Applications/Google Chrome.app" ] || [ -d "$HOME/Applications/Google Chrome.app" ]; then CHROME_FOUND="yes"; fi
else
  for c in google-chrome google-chrome-stable chromium-browser chromium; do
    if command -v "$c" >/dev/null 2>&1; then CHROME_FOUND="yes"; break; fi
  done
fi
if [ -n "$CHROME_FOUND" ]; then ok "Google Chrome"
else warn "Google Chrome not found — install it before running: https://google.com/chrome"; fi

# ----------------------------------------------------------- source + build
echo
if [ -d "$APP_DIR/.git" ]; then
  info "Updating $APP_DIR to $REF..."
  git -C "$APP_DIR" remote set-url origin "$GIT_URL"
  git -C "$APP_DIR" fetch -q --depth 1 origin "$REF"
  git -C "$APP_DIR" reset -q --hard FETCH_HEAD
else
  # An older install (release tarball) is replaced; ~/.gemini-code/profile and config stay.
  rm -rf "$APP_DIR"
  mkdir -p "$HOME_DIR"
  info "Cloning $REPO ($REF) into $APP_DIR..."
  git clone -q --depth 1 --branch "$REF" "$GIT_URL" "$APP_DIR"
fi
ok "Source at $(git -C "$APP_DIR" rev-parse --short HEAD)"

LOG="$HOME_DIR/install.log"
: > "$LOG"
build_failed() {
  printf '  \033[31m✗\033[0m %s\n' "$1" >&2
  echo >&2
  echo "  ---- last lines of $LOG ----" >&2
  tail -n 40 "$LOG" | sed 's/^/  | /' >&2
  echo "  ----" >&2
  echo >&2
  info "Common causes:" >&2
  info "  * no access to registry.npmjs.org (VPN, proxy or firewall): try another network," >&2
  info "    or set your proxy: npm config set proxy http://host:port && npm config set https-proxy http://host:port" >&2
  info "  * an old Node first on PATH: node -v must be 20 or newer (brew install node)" >&2
  info "  * a broken npm cache: npm cache clean --force, then re-run the install command" >&2
  info "Full log: $LOG" >&2
  exit 1
}

info "Installing dependencies (npm, a minute or two; log: $LOG)..."
(
  cd "$APP_DIR"
  rm -rf node_modules
  npm ci --no-audit --no-fund --ignore-scripts --loglevel=error >>"$LOG" 2>&1 \
    || { echo "--- npm ci failed, trying npm install ---" >>"$LOG"; npm install --no-audit --no-fund --ignore-scripts --loglevel=error >>"$LOG" 2>&1; }
) || build_failed "Installing npm dependencies failed."
# esbuild's postinstall fetches its native binary; it's only a dev tool, so failure isn't fatal.
( cd "$APP_DIR" && npm rebuild esbuild >>"$LOG" 2>&1 ) || echo "(esbuild postinstall failed; not needed for the build)" >>"$LOG"
ok "Dependencies installed"

info "Building..."
( cd "$APP_DIR" && npm run build >>"$LOG" 2>&1 ) || build_failed "Build failed (TypeScript compile)."
[ -f "$APP_DIR/dist/cli.js" ] || build_failed "Build produced no dist/cli.js"
ok "Built"

# --------------------------------------------------------------- launchers
mkdir -p "$PREFIX"
# Absolute paths, so the launchers work from GUI apps and shells that lack Homebrew's PATH.
LAUNCH_PATH="$(dirname "$NODE_BIN"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
cat > "$PREFIX/gemini-code" <<EOF
#!/usr/bin/env bash
# Installed by gemini-code's install.sh — re-run that to update.
export PATH="\$PATH:$LAUNCH_PATH"
exec "$NODE_BIN" "$APP_DIR/dist/cli.js" "\$@"
EOF
chmod +x "$PREFIX/gemini-code"
ok "gemini-code -> $PREFIX/gemini-code"

# ------------------------------------------------------------- desktop app
UI_OK=""
if [ -z "${GEMINI_CODE_NO_UI:-}" ]; then
  echo
  find_python() {
    for p in python3.13 python3.12 python3.11 python3.10 python3; do
      if command -v "$p" >/dev/null 2>&1 && "$p" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)' 2>/dev/null; then
        command -v "$p"
        return 0
      fi
    done
    return 1
  }
  PY="$(find_python || true)"
  if [ -z "$PY" ] && brew_install python@3.12 "Python 3.10+ for the desktop app"; then
    PY="$(find_python || true)"
  fi
  if [ -z "$PY" ]; then
    warn "Desktop app skipped: needs Python 3.10+ (macOS: brew install python). The terminal app works without it."
  else
    info "Setting up the desktop app with $("$PY" --version)..."
    VENV="$APP_DIR/ui/.venv"
    if ! "$VENV/bin/python" -c 'import sys' 2>/dev/null; then
      rm -rf "$VENV"
      "$PY" -m venv "$VENV"
    fi
    if "$VENV/bin/python" -m pip install -q --disable-pip-version-check -r "$APP_DIR/ui/requirements.txt" >/dev/null 2>&1; then
      cat > "$PREFIX/gemini-code-ui" <<EOF
#!/usr/bin/env bash
# Installed by gemini-code's install.sh — opens the gemini-code desktop app.
export PATH="\$PATH:$LAUNCH_PATH"
cd "$APP_DIR/ui" && exec "$VENV/bin/python" -m gemini_code_ui "\$@"
EOF
      chmod +x "$PREFIX/gemini-code-ui"
      UI_OK="yes"
      ok "gemini-code-ui -> $PREFIX/gemini-code-ui"

      if [ "$PLATFORM" = "macOS" ]; then
        # A small .app so it can be opened from Launchpad / Spotlight / the Dock.
        APP_BUNDLE="$HOME/Applications/Gemini Code.app"
        rm -rf "$APP_BUNDLE"
        mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources"
        cat > "$APP_BUNDLE/Contents/MacOS/gemini-code-ui" <<EOF
#!/usr/bin/env bash
exec "$PREFIX/gemini-code-ui" "\$@" >>"$HOME_DIR/ui.log" 2>&1
EOF
        chmod +x "$APP_BUNDLE/Contents/MacOS/gemini-code-ui"
        ICON_KEY=""
        LOGO="$APP_DIR/ui/gemini_code_ui/assets/logo.png"
        if [ -f "$LOGO" ] && command -v iconutil >/dev/null 2>&1 && command -v sips >/dev/null 2>&1; then
          TMP_ICON="$(mktemp -d)"
          SET="$TMP_ICON/logo.iconset"
          mkdir -p "$SET"
          for s in 16 32 128 256 512; do
            sips -z $s $s "$LOGO" --out "$SET/icon_${s}x${s}.png" >/dev/null 2>&1 || true
            d=$((s * 2))
            sips -z $d $d "$LOGO" --out "$SET/icon_${s}x${s}@2x.png" >/dev/null 2>&1 || true
          done
          if iconutil -c icns "$SET" -o "$APP_BUNDLE/Contents/Resources/logo.icns" 2>/dev/null; then
            ICON_KEY="<key>CFBundleIconFile</key><string>logo</string>"
          fi
          rm -rf "$TMP_ICON"
        fi
        cat > "$APP_BUNDLE/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Gemini Code</string>
  <key>CFBundleDisplayName</key><string>Gemini Code</string>
  <key>CFBundleIdentifier</key><string>io.github.gemini-code.ui</string>
  <key>CFBundleExecutable</key><string>gemini-code-ui</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>NSHighResolutionCapable</key><true/>
  $ICON_KEY
</dict></plist>
EOF
        ok "Gemini Code.app -> ~/Applications (Spotlight: \"Gemini Code\")"
      fi
    else
      warn "Desktop app skipped: installing PySide6 failed. Retry: $VENV/bin/pip install -r $APP_DIR/ui/requirements.txt"
    fi
  fi
fi

# ------------------------------------------------------------------- PATH
echo
PATH_LINE="export PATH=\"$PREFIX:\$PATH\""
MARK="# added by gemini-code installer"
if [ -z "${GEMINI_CODE_NO_PATH:-}" ]; then
  case "${SHELL:-}" in
    *zsh)  PROFILES="$HOME/.zshrc" ;;
    *bash) if [ "$PLATFORM" = "macOS" ]; then PROFILES="$HOME/.bash_profile"; else PROFILES="$HOME/.bashrc"; fi ;;
    *)     PROFILES="$HOME/.profile" ;;
  esac
  # zsh is macOS's default shell; cover it even when your login shell is another one.
  if [ "$PLATFORM" = "macOS" ] && [ "$PROFILES" != "$HOME/.zshrc" ]; then PROFILES="$PROFILES:$HOME/.zshrc"; fi
  IFS=':' read -r -a RCS <<< "$PROFILES"
  for rc in "${RCS[@]}"; do
    if [ -f "$rc" ] && grep -qF "$MARK" "$rc"; then
      ok "PATH already set in $rc"
    else
      printf '\n%s\n%s\n' "$MARK" "$PATH_LINE" >> "$rc"
      ok "Added $PREFIX to PATH in $rc"
    fi
  done
else
  info "Left shell profiles alone (GEMINI_CODE_NO_PATH). Add this yourself: $PATH_LINE"
fi
export PATH="$PREFIX:$PATH"

# An older `npm link` of gemini-code would shadow the new launcher on some PATHs.
OTHER="$(type -ap gemini-code 2>/dev/null | grep -vx "$PREFIX/gemini-code" | head -1 || true)"
if [ -n "$OTHER" ]; then warn "Another gemini-code is also on your PATH: $OTHER (remove it with: npm unlink -g gemini-code)"; fi

echo
"$PREFIX/gemini-code" doctor 2>/dev/null || true
bold "Installed $("$PREFIX/gemini-code" --version 2>/dev/null || echo gemini-code)"
info "Open a new terminal (or run: exec \$SHELL -l), then:"
info "  cd into any project and run:  gemini-code"
if [ -n "$UI_OK" ]; then
  if [ "$PLATFORM" = "macOS" ]; then info "  desktop app:  gemini-code-ui   (or open \"Gemini Code\" from Spotlight)"
  else info "  desktop app:  gemini-code-ui"; fi
fi
info "The first run opens Chrome — sign in to Gemini by hand once; the session is kept."
info "Update any time by running the same install command again."
echo
info "Docs: https://github.com/$REPO"
