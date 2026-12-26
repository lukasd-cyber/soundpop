#!/bin/sh
# Builds with a local stand-in backend and runs the account tests.
cd "$(dirname "$0")/.."; pkill -f "[t]sx tests/fake"; pkill -f "[p]ort 4174"; VITE_SUPABASE_URL=http://localhost:54321 VITE_SUPABASE_ANON_KEY=anon VITE_EMAIL_LOGIN=$([ "$1" = google ] || echo 1) npx vite build --outDir /tmp/dist-cloud 2>&1 | grep -E "error|built"
npx tsx tests/fake-supabase.ts > /tmp/fs.log 2>&1 & npx vite preview --outDir /tmp/dist-cloud --port 4174 --strictPort > /tmp/p2.log 2>&1 & sleep 5; node tests/cloud${1:+-$1}.mjs; R=$?; pkill -f "[t]sx tests/fake"; pkill -f "[p]ort 4174"; exit $R
