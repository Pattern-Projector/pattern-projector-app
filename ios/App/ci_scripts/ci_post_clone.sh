#!/bin/sh

set -e

# Disable Homebrew auto-updates to save 2-3 minutes of build time
export HOMEBREW_NO_AUTO_UPDATE=1
brew install node

# Navigate to the repository root where package.json lives
cd ../../

# Ensure local node_modules/.bin is accessible in the PATH
export PATH="$PWD/node_modules/.bin:$PATH"

# Force npm to install all dependencies including devDependencies (where vite lives)
npm ci --include=dev

# Run your build and capacitor sync
npm run build
npx cap sync ios