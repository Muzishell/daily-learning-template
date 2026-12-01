#!/usr/bin/env bash
# Writes today's quiz locally with your own Claude Code login (no API key needed).
# Same steps as .github/workflows/daily-quiz.yml, but clones over SSH and does not commit.
set -euo pipefail
cd "$(dirname "$0")/.."

eval "$(node scripts/daily.mjs status | sed 's/^/QUIZ_/')"
if [ "$QUIZ_exists" = "true" ]; then echo "Quiz for $QUIZ_date already exists."; exit 0; fi

# Clone the repos over SSH (your ~/.ssh key) instead of https, for this run only.
GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0="url.git@github.com:.insteadOf" GIT_CONFIG_VALUE_0="https://github.com/" \
  node scripts/daily.mjs fetch

model=$(node -p 'require("./learnings.config.json").quizModel || "claude-opus-5-5"')
claude -p "$(node scripts/daily.mjs prompt)" \
  --model "$model" \
  --allowedTools "Read" "Write" "Edit" "Glob" "Grep" "TodoWrite" \
    "Bash(npm run check)" "Bash(node scripts/validate.mjs)" "Bash(node scripts/check-challenges.mjs)" \
    "Bash(git -C sources/:*)" "Bash(ls:*)" "Bash(wc:*)" "Bash(date:*)" \
  --disallowedTools "WebFetch" "WebSearch"

npm run check
echo "Quiz for $QUIZ_date written. Run: npm run dev  → http://localhost:8787"
