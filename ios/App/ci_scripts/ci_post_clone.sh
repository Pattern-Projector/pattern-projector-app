#!/bin/sh

set -e

# Disable Homebrew auto-updates to save build time
export HOMEBREW_NO_AUTO_UPDATE=1
brew install node

# Navigate directly to the repository root using Xcode Cloud's environment variable
cd "$CI_PRIMARY_REPOSITORY_PATH"

# Ensure local binaries (vite, cap) are accessible
export PATH="$PWD/node_modules/.bin:$PATH"

# Install dependencies including devDependencies
npm ci --include=dev

# Build the web assets
npm run build

# If the ios platform folder is not tracked in git, add it; otherwise sync
if [ ! -d "ios/App" ]; then
  npx cap add ios
fi

# Sync assets and plugins into the native project
npx cap sync ios