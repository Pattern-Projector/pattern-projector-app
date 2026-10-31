#!/bin/sh

set -e

brew install node

cd ../../

npm run build

npx cap sync ios